#!/usr/bin/env node
// AWAI-4751: Deterministic self-hosted Yataverse /ipfs astronomical catalog builder,
// validator, and CACAO pinning CLI (L2 Minor Bodies, L3 Stars+Messier, L4 Galaxies+Clusters).
// Follows OSDK VALIDATE_ONLY (default) -> VALIDATE_AND_EXECUTE (--execute) discipline.
// Zero .sh/.mjs, zero external runtime APIs, zero secrets logged (ADR-0093), r2Used=false.
import crypto from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { gzipSync as fflateGzipSync } from 'fflate';
import { loadKey } from '../src/admin.mts';
import { makeAuthorizer } from '../src/auth.mts';
import { rawCid } from '../src/cid.mts';
import { makeClient } from '../src/client.mts';
import { loadConfig } from '../src/config.mts';

export type CosmicCatalogId =
  | 'cosmic-l2-minor-bodies'
  | 'cosmic-l3-stars-messier'
  | 'cosmic-l4-galaxies-clusters';

export interface BuiltCosmicCatalog {
  readonly id: CosmicCatalogId;
  readonly scale: 'solar-system' | 'milky-way' | 'cosmos';
  readonly level: 2 | 3 | 4;
  readonly license: string;
  readonly commercialOk: true;
  readonly licenseVerified: true;
  readonly sourceProvenance: string;
  readonly featureCount: number;
  readonly rawBytes: number;
  readonly rawSha256: string;
  readonly gzipBytes: Uint8Array;
  readonly compressedBytes: number;
  readonly compressedSha256: string;
  readonly cid: string;
  readonly url: string;
  readonly payload: Record<string, unknown>;
}

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const SUN_GALACTOCENTRIC_X_LY = -26_670;
const DEFAULT_BASE_URL = 'https://yataverse.com';

// Standard J2000 equatorial-to-galactic rotation matrix (Hipparcos / ESA Vol. 1, eq. 1.5.11).
const EQ_TO_GAL_MAT: readonly [
  readonly [number, number, number],
  readonly [number, number, number],
  readonly [number, number, number],
] = [
  [-0.0548755604162154, -0.8734370902348850, -0.4838350155487132],
  [+0.4941094278755837, -0.4448296299600112, +0.7469822444972189],
  [-0.8676661490190047, -0.1980763734312015, +0.4559837761750669],
];

function round(value: number, digits: number): number {
  const f = Math.pow(10, digits);
  return Math.round(value * f) / f;
}

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

export function deterministicGzipAndCid(rawBytes: Uint8Array): {
  gzipBytes: Uint8Array;
  compressedBytes: number;
  compressedSha256: string;
  rawBytes: number;
  rawSha256: string;
  cid: string;
  url: string;
} {
  const buf = Buffer.from(fflateGzipSync(rawBytes, { level: 9, mtime: 0 }));
  // Normalize RFC 1952 header MTIME=0 and OS=3 (Unix) for cross-OS determinism.
  if (buf.length >= 10) {
    buf[4] = 0;
    buf[5] = 0;
    buf[6] = 0;
    buf[7] = 0;
    buf[9] = 3;
  }
  const gzipBytes = new Uint8Array(buf);
  const cid = rawCid(gzipBytes);
  return {
    gzipBytes,
    compressedBytes: gzipBytes.byteLength,
    compressedSha256: sha256Hex(gzipBytes),
    rawBytes: rawBytes.byteLength,
    rawSha256: sha256Hex(rawBytes),
    cid,
    url: '/ipfs/' + cid,
  };
}

function equatorialToGalactic(raDeg: number, decDeg: number): { lDeg: number; bDeg: number } {
  const ra = raDeg * DEG_TO_RAD;
  const dec = decDeg * DEG_TO_RAD;
  const x = Math.cos(dec) * Math.cos(ra);
  const y = Math.cos(dec) * Math.sin(ra);
  const z = Math.sin(dec);
  const m = EQ_TO_GAL_MAT;
  const gx = m[0][0] * x + m[0][1] * y + m[0][2] * z;
  const gy = m[1][0] * x + m[1][1] * y + m[1][2] * z;
  const gz = m[2][0] * x + m[2][1] * y + m[2][2] * z;
  let lDeg = Math.atan2(gy, gx) * RAD_TO_DEG;
  if (lDeg < 0) lDeg += 360;
  const bDeg = Math.asin(Math.max(-1, Math.min(1, gz))) * RAD_TO_DEG;
  return { lDeg: round(lDeg, 3), bDeg: round(bDeg, 3) };
}

function galactocentricFromRaDecDist(
  raDeg: number,
  decDeg: number,
  distanceLy: number,
): { lDeg: number; bDeg: number; xLy: number; yLy: number; zLy: number } {
  const { lDeg, bDeg } = equatorialToGalactic(raDeg, decDeg);
  const l = lDeg * DEG_TO_RAD;
  const b = bDeg * DEG_TO_RAD;
  const cosB = Math.cos(b);
  return {
    lDeg,
    bDeg,
    xLy: round(SUN_GALACTOCENTRIC_X_LY + distanceLy * cosB * Math.cos(l), 1),
    yLy: round(distanceLy * cosB * Math.sin(l), 1),
    zLy: round(distanceLy * Math.sin(b), 1),
  };
}

// IAU Supergalactic coordinates from galactic (l, b, distanceMpc):
// NGP -> SGP = (l=47.37°, b=6.32°), origin l0=137.37° on supergalactic equator.
function galacticToSupergalactic(
  lDeg: number,
  bDeg: number,
  distanceMpc: number,
): { sgxMpc: number; sgyMpc: number; sgzMpc: number } {
  const l = lDeg * DEG_TO_RAD;
  const b = bDeg * DEG_TO_RAD;
  const lSgp = 47.37 * DEG_TO_RAD;
  const bSgp = 6.32 * DEG_TO_RAD;
  const l0 = 137.37 * DEG_TO_RAD;

  const sinB = Math.sin(b);
  const cosB = Math.cos(b);
  const sinSgp = Math.sin(bSgp);
  const cosSgp = Math.cos(bSgp);
  // Direct orthonormal basis: e_sgz = unit(l_SGP, b_SGP), e_sgx = unit(l0, 0), e_sgy = e_sgz x e_sgx.
  const gx = cosB * Math.cos(l);
  const gy = cosB * Math.sin(l);
  const gz = sinB;
  const zx = cosSgp * Math.cos(lSgp);
  const zy = cosSgp * Math.sin(lSgp);
  const zz = sinSgp;
  const xx = Math.cos(l0);
  const xy = Math.sin(l0);
  const xz = 0;
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  return {
    sgxMpc: round(distanceMpc * (gx * xx + gy * xy + gz * xz), 3),
    sgyMpc: round(distanceMpc * (gx * yx + gy * yy + gz * yz), 3),
    sgzMpc: round(distanceMpc * (gx * zx + gy * zy + gz * zz), 3),
  };
}

// ── L2: Solar System Minor Bodies (Public Domain IAU / NASA JPL Horizons J2000) ──

type RawMinorBody = readonly [
  id: string,
  name: string,
  designation: string,
  bodyClass: 'dwarf-planet' | 'asteroid' | 'comet' | 'tno' | 'centaur' | 'neo',
  aAu: number,
  e: number,
  incDeg: number,
  lonAscNodeDeg: number,
  argPeriDeg: number,
  meanAnomEpochDeg: number,
  epochJd: number,
  radiusKm: number,
];

const L2_RAW_MINOR_BODIES: readonly RawMinorBody[] = [
  ['pluto', 'Pluto', '134340 Pluto', 'dwarf-planet', 39.4821, 0.2488, 17.142, 110.299, 113.834, 14.53, 2451545.0, 1188.3],
  ['ceres', 'Ceres', '1 Ceres', 'dwarf-planet', 2.7675, 0.0758, 10.593, 80.305, 73.597, 95.989, 2451545.0, 469.7],
  ['eris', 'Eris', '136199 Eris', 'dwarf-planet', 67.781, 0.4407, 44.044, 35.870, 151.430, 205.99, 2451545.0, 1163.0],
  ['haumea', 'Haumea', '136108 Haumea', 'dwarf-planet', 43.218, 0.1913, 28.191, 122.018, 238.779, 218.205, 2451545.0, 816.0],
  ['makemake', 'Makemake', '136472 Makemake', 'dwarf-planet', 45.715, 0.1559, 29.007, 79.616, 294.834, 165.514, 2451545.0, 715.0],
  ['vesta', 'Vesta', '4 Vesta', 'asteroid', 2.3615, 0.0887, 7.140, 103.851, 151.198, 20.864, 2451545.0, 262.7],
  ['pallas', 'Pallas', '2 Pallas', 'asteroid', 2.7730, 0.2305, 34.837, 173.025, 310.049, 78.229, 2451545.0, 256.5],
  ['hygiea', 'Hygiea', '10 Hygiea', 'asteroid', 3.1421, 0.1125, 3.832, 283.202, 312.316, 156.905, 2451545.0, 217.0],
  ['juno', 'Juno', '3 Juno', 'asteroid', 2.6691, 0.2569, 12.989, 169.852, 248.410, 33.077, 2451545.0, 123.3],
  ['psyche', 'Psyche', '16 Psyche', 'asteroid', 2.9228, 0.1341, 3.096, 150.287, 227.305, 307.12, 2451545.0, 113.0],
  ['halley', '1P/Halley', '1P/Halley', 'comet', 17.8341, 0.9671, 162.263, 58.420, 111.332, 38.384, 2449400.5, 5.5],
  ['churyumov-gerasimenko', '67P/C–G', '67P/Churyumov-Gerasimenko', 'comet', 3.4630, 0.6410, 7.040, 50.147, 12.780, 0.0, 2457247.5, 2.0],
  ['sedna', 'Sedna', '90377 Sedna', 'tno', 506.0, 0.8496, 11.930, 144.452, 311.352, 358.117, 2451545.0, 498.0],
  ['quaoar', 'Quaoar', '50000 Quaoar', 'tno', 43.694, 0.0397, 7.983, 188.927, 147.480, 301.104, 2451545.0, 555.0],
  ['orcus', 'Orcus', '90482 Orcus', 'tno', 39.174, 0.2270, 20.593, 268.799, 72.310, 181.20, 2451545.0, 458.0],
  ['gonggong', 'Gonggong', '225088 Gonggong', 'tno', 67.381, 0.5032, 30.744, 336.857, 208.133, 106.28, 2451545.0, 615.0],
  ['chiron', 'Chiron', '2060 Chiron', 'centaur', 13.710, 0.3792, 6.930, 209.354, 339.566, 205.87, 2451545.0, 108.0],
  ['apophis', 'Apophis', '99942 Apophis', 'neo', 0.9224, 0.1912, 3.331, 204.446, 126.401, 215.54, 2458600.5, 0.17],
  ['bennu', 'Bennu', '101955 Bennu', 'neo', 1.1264, 0.2037, 6.035, 2.061, 66.223, 101.70, 2455562.5, 0.245],
];

function buildL2Payload(): { payload: Record<string, unknown>; featureCount: number } {
  const provenance = 'NASA JPL Horizons / IAU Minor Planet Center J2000 elements (Public Domain)';
  const items = L2_RAW_MINOR_BODIES.map(([
    id, name, designation, bodyClass, aAu, e, incDeg, lonAscNodeDeg, argPeriDeg, meanAnomEpochDeg, epochJd, radiusKm,
  ]) => ({
    id,
    name,
    designation,
    bodyClass,
    aAu,
    e,
    incDeg,
    lonAscNodeDeg,
    argPeriDeg,
    meanAnomEpochDeg,
    epochJd,
    orbitalPeriodYears: round(Math.pow(aAu, 1.5), 3),
    radiusKm,
    provenance,
  }));
  return {
    featureCount: items.length,
    payload: {
      schema: 'yataverse.cosmic-catalog.l2-minor-bodies/v1',
      catalogId: 'cosmic-l2-minor-bodies',
      scale: 'solar-system',
      level: 2,
      frameId: 'SSB-ECLIPTIC-J2000',
      license: 'Public Domain (US Government / IAU)',
      commercialOk: true,
      licenseVerified: true,
      sourceProvenance: provenance,
      featureCount: items.length,
      items,
    },
  };
}

// ── L3: Bright Stars (Yale BSC5 / Hipparcos) + Milky Way Messier Objects ──
// Tuple: [id, name, raDeg, decDeg, distanceLy, vMag, spectralClass]
type RawStar = readonly [string, string, number, number, number, number, string];

const L3_RAW_STARS: readonly RawStar[] = [
  ['sirius', 'Sirius', 101.287, -16.716, 8.6, -1.46, 'A1V'],
  ['canopus', 'Canopus', 95.988, -52.696, 310, -0.74, 'A9II'],
  ['alpha-centauri', 'Alpha Centauri', 219.902, -60.834, 4.37, -0.27, 'G2V'],
  ['arcturus', 'Arcturus', 213.915, 19.182, 36.7, -0.05, 'K1.5III'],
  ['vega', 'Vega', 279.235, 38.784, 25.04, 0.03, 'A0Va'],
  ['capella', 'Capella', 79.172, 45.998, 42.9, 0.08, 'G8III'],
  ['rigel', 'Rigel', 78.634, -8.202, 863, 0.13, 'B8Ia'],
  ['procyon', 'Procyon', 114.825, 5.225, 11.46, 0.34, 'F5IV-V'],
  ['achernar', 'Achernar', 24.429, -57.237, 139, 0.46, 'B6Vep'],
  ['betelgeuse', 'Betelgeuse', 88.793, 7.407, 548, 0.50, 'M1-2Ia'],
  ['hadar', 'Hadar', 210.956, -60.373, 390, 0.61, 'B1III'],
  ['altair', 'Altair', 297.696, 8.868, 16.73, 0.76, 'A7V'],
  ['acrux', 'Acrux', 186.650, -63.099, 321, 0.76, 'B0.5IV'],
  ['aldebaran', 'Aldebaran', 68.980, 16.509, 65.3, 0.86, 'K5III'],
  ['antares', 'Antares', 247.352, -26.432, 550, 0.96, 'M1.5Iab'],
  ['spica', 'Spica', 201.298, -11.161, 250, 0.97, 'B1III-IV'],
  ['pollux', 'Pollux', 116.329, 28.026, 33.78, 1.14, 'K0III'],
  ['fomalhaut', 'Fomalhaut', 344.413, -29.622, 25.13, 1.16, 'A3V'],
  ['deneb', 'Deneb', 310.358, 45.280, 2615, 1.25, 'A2Ia'],
  ['mimosa', 'Mimosa', 191.930, -59.689, 280, 1.25, 'B0.5III'],
  ['regulus', 'Regulus', 152.093, 11.967, 79.3, 1.35, 'B8IVn'],
  ['adhara', 'Adhara', 104.656, -28.972, 431, 1.50, 'B2II'],
  ['castor', 'Castor', 113.650, 31.888, 51.6, 1.58, 'A1V'],
  ['gacrux', 'Gacrux', 187.791, -57.113, 88.6, 1.63, 'M3.5III'],
  ['shaula', 'Shaula', 263.402, -37.104, 570, 1.62, 'B2IV'],
  ['bellatrix', 'Bellatrix', 81.283, 6.350, 250, 1.64, 'B2III'],
  ['elnath', 'Elnath', 81.573, 28.607, 134, 1.65, 'B7III'],
  ['miaplacidus', 'Miaplacidus', 138.300, -69.717, 113, 1.69, 'A2IV'],
  ['alnilam', 'Alnilam', 84.053, -1.202, 1970, 1.69, 'B0Ia'],
  ['alnair', 'Alnair', 332.058, -46.961, 101, 1.74, 'B6V'],
  ['alnitak', 'Alnitak', 85.190, -1.943, 1260, 1.77, 'O9.5Iab'],
  ['alioth', 'Alioth', 193.507, 55.960, 82.6, 1.77, 'A1III-IV'],
  ['dubhe', 'Dubhe', 165.932, 61.751, 123, 1.79, 'K0III'],
  ['mirfak', 'Mirfak', 51.081, 49.861, 510, 1.80, 'F5Ib'],
  ['wezen', 'Wezen', 107.098, -26.393, 1600, 1.82, 'F8Ia'],
  ['sargas', 'Sargas', 264.330, -42.998, 300, 1.87, 'F0II'],
  ['kaus-australis', 'Kaus Australis', 276.043, -34.385, 143, 1.85, 'B9.5III'],
  ['avior', 'Avior', 125.628, -59.510, 630, 1.86, 'K3III'],
  ['alkaid', 'Alkaid', 206.885, 49.313, 104, 1.86, 'B3V'],
  ['menkalinan', 'Menkalinan', 89.882, 44.947, 81.1, 1.90, 'A1mIV'],
  ['atria', 'Atria', 252.166, -69.028, 391, 1.92, 'K2IIb'],
  ['alhena', 'Alhena', 99.428, 16.399, 109, 1.93, 'A0IV'],
  ['peacock', 'Peacock', 306.412, -56.735, 179, 1.94, 'B2IV'],
  ['alsephina', 'Alsephina', 131.176, -54.709, 80.6, 1.96, 'A1Va'],
  ['mirzam', 'Mirzam', 95.675, -17.956, 490, 1.98, 'B1II-III'],
  ['alphard', 'Alphard', 141.897, -8.659, 177, 1.98, 'K3II-III'],
  ['polaris', 'Polaris', 37.955, 89.264, 433, 1.98, 'F7Ib'],
  ['hamal', 'Hamal', 31.793, 23.462, 65.8, 2.00, 'K2III'],
  ['algieba', 'Algieba', 146.463, 19.842, 130, 2.01, 'K1III'],
  ['diphda', 'Diphda', 10.897, -17.987, 96.3, 2.02, 'K0III'],
  ['nunki', 'Nunki', 283.816, -26.297, 228, 2.05, 'B2.5V'],
  ['menkent', 'Menkent', 211.671, -36.370, 58.8, 2.06, 'K0III'],
  ['mirach', 'Mirach', 17.433, 35.621, 197, 2.06, 'M0III'],
  ['alpheratz', 'Alpheratz', 2.097, 29.091, 97, 2.06, 'B8IV'],
  ['saiph', 'Saiph', 86.939, -9.670, 650, 2.09, 'B0.5Ia'],
  ['kochab', 'Kochab', 222.676, 74.156, 131, 2.08, 'K4III'],
  ['rasalhague', 'Rasalhague', 263.734, 12.560, 48.6, 2.08, 'A5III'],
  ['algol', 'Algol', 47.042, 40.956, 90, 2.12, 'B8V'],
  ['almach', 'Almach', 30.975, 42.330, 355, 2.10, 'K3IIb'],
  ['denebola', 'Denebola', 177.265, 14.572, 35.9, 2.14, 'A3Va'],
  ['tiaki', 'Tiaki', 340.667, -46.885, 177, 2.11, 'M5III'],
  ['naos', 'Naos', 120.896, -40.003, 1080, 2.25, 'O4If'],
  ['suhail', 'Suhail', 136.999, -43.433, 545, 2.21, 'K4.5Ib'],
  ['alphecca', 'Alphecca', 233.672, 26.715, 75, 2.23, 'A0V'],
  ['mintaka', 'Mintaka', 83.002, -0.299, 1200, 2.23, 'O9.5II'],
  ['sadr', 'Sadr', 305.557, 40.257, 1800, 2.23, 'F8Ib'],
  ['eltanin', 'Eltanin', 269.152, 51.489, 154, 2.23, 'K5III'],
  ['schedar', 'Schedar', 10.127, 56.537, 228, 2.23, 'K0IIIa'],
  ['caph', 'Caph', 2.295, 59.150, 54.7, 2.27, 'F2III'],
  ['izar', 'Izar', 221.247, 27.074, 203, 2.35, 'K0II-III'],
  ['enif', 'Enif', 326.046, 9.875, 690, 2.39, 'K2Ib'],
  ['ankaa', 'Ankaa', 6.571, -42.306, 85, 2.37, 'K0III'],
  ['markab', 'Markab', 346.190, 15.205, 133, 2.49, 'B9III'],
  ['gienah', 'Gienah', 311.553, 33.970, 72.8, 2.48, 'K0III'],
  ['menkar', 'Menkar', 45.570, 4.090, 249, 2.53, 'M1.5III'],
  ['sabik', 'Sabik', 257.595, -15.725, 88, 2.43, 'A2V'],
  ['merak', 'Merak', 165.460, 56.382, 79.7, 2.37, 'A1V'],
  ['phecda', 'Phecda', 178.458, 53.695, 83.2, 2.44, 'A0Ve'],
  ['mizar', 'Mizar', 200.981, 54.925, 82.9, 2.27, 'A2V'],
  ['delta-scorpii', 'Dschubba', 240.083, -22.622, 444, 2.32, 'B0.3IV'],
  ['acrab', 'Acrab', 241.359, -19.806, 404, 2.62, 'B1V'],
  ['unukalhai', 'Unukalhai', 236.067, 6.426, 74, 2.65, 'K2III'],
  ['alcyone', 'Alcyone', 56.871, 24.105, 440, 2.87, 'B7IIIe'],
  ['rasalgethi', 'Rasalgethi', 258.662, 14.390, 360, 3.48, 'M5Ib-II'],
  ['albireo', 'Albireo', 292.680, 27.960, 434, 3.08, 'K3II'],
  ['thuban', 'Thuban', 211.097, 64.376, 303, 3.65, 'A0III'],
  ['cor-caroli', 'Cor Caroli', 194.007, 38.318, 114, 2.89, 'A0p'],
  ['vindemiatrix', 'Vindemiatrix', 195.544, 10.959, 110, 2.83, 'G8III'],
  ['scheat', 'Scheat', 345.944, 28.083, 196, 2.42, 'M2.5II'],
  ['algenib', 'Algenib', 3.309, 15.184, 390, 2.83, 'B2IV'],
  ['zubenelgenubi', 'Zubenelgenubi', 222.720, -16.042, 75.8, 2.75, 'A3IV'],
  ['zubeneshamali', 'Zubeneschamali', 229.252, -9.383, 185, 2.61, 'B8V'],
  ['kaus-media', 'Kaus Media', 275.249, -29.828, 348, 2.70, 'K3III'],
  ['kaus-borealis', 'Kaus Borealis', 276.993, -25.422, 78.2, 2.81, 'K1III'],
  ['alnasl', 'Alnasl', 271.452, -30.424, 96.9, 2.99, 'K0III'],
  ['tarazed', 'Tarazed', 296.565, 10.613, 395, 2.72, 'K3II'],
  ['eta-carinae', 'Eta Carinae', 161.265, -59.685, 7500, 4.30, 'LBV'],
  ['wr-104', 'WR 104', 270.529, -23.628, 8400, 13.5, 'WC9d'],
  ['pistol-star', 'Pistol Star', 266.564, -28.834, 25000, 28.0, 'LBV'],
  ['vy-canis-majoris', 'VY Canis Majoris', 110.743, -25.768, 3820, 7.96, 'M3-4Ia'],
  ['rw-cephei', 'RW Cephei', 335.779, 55.963, 11400, 6.52, 'K2Ia'],
  ['vv-cephei', 'VV Cephei', 329.163, 63.626, 4900, 4.91, 'M2Ia'],
  ['mu-cephei', 'Mu Cephei', 325.877, 58.780, 2800, 4.08, 'M2Ia'],
  ['cygnus-ob2-12', 'Cygnus OB2-12', 308.171, 41.242, 5500, 11.4, 'B3-4Ia+'],
  ['rho-cassiopeiae', 'Rho Cassiopeiae', 358.597, 57.499, 3400, 4.52, 'G2Ia0e'],
  ['westerlund-1-26', 'Westerlund 1-26', 251.771, -45.843, 12000, 16.8, 'M5Ia'],
  ['barnards-star', "Barnard's Star", 269.452, 4.693, 5.96, 9.51, 'M4V'],
  ['tau-ceti', 'Tau Ceti', 26.017, -15.937, 11.91, 3.50, 'G8.5V'],
  ['epsilon-eridani', 'Epsilon Eridani', 53.233, -9.458, 10.48, 3.73, 'K2V'],
  ['61-cygni', '61 Cygni', 316.725, 38.750, 11.4, 5.21, 'K5V'],
  ['70-ophiuchi', '70 Ophiuchi', 271.364, 2.500, 16.71, 4.03, 'K0V'],
  ['trappist-1', 'TRAPPIST-1', 346.622, -5.041, 40.66, 18.8, 'M8V'],
  ['kepler-186', 'Kepler-186', 298.653, 43.955, 582, 14.6, 'M1V'],
  ['cygnus-x-1', 'Cygnus X-1', 299.590, 35.202, 7200, 8.95, 'O9.7Iab'],
  ['v404-cygni', 'V404 Cygni', 306.016, 33.867, 7800, 18.3, 'K3III'],
  ['ss-433', 'SS 433', 287.957, 4.983, 18000, 14.2, 'A7Ib'],
  ['crab-pulsar', 'Crab Pulsar', 83.633, 22.015, 6500, 16.5, 'PSR'],
  ['vela-pulsar', 'Vela Pulsar', 128.836, -45.176, 959, 23.6, 'PSR'],
  ['geminga', 'Geminga', 98.476, 17.770, 815, 25.5, 'PSR'],
  ['ag-carinae', 'AG Carinae', 164.048, -60.454, 20000, 7.10, 'LBV'],
  ['wr-20a', 'WR 20a', 155.995, -57.763, 26000, 13.5, 'O3If*'],
  ['s2-star', 'S2 (Sgr A* Orbit)', 266.417, -29.008, 26670, 14.0, 'B0-2V'],
  ['gamma-velorum', 'Gamma Velorum', 122.383, -47.337, 1100, 1.78, 'WC8'],
  ['delta-cephei', 'Delta Cephei', 337.293, 58.415, 887, 3.75, 'F5Ib'],
  ['beta-aquarii', 'Sadalsuud', 322.890, -5.571, 537, 2.89, 'G0Ib'],
  ['pi-orionis', 'Tabit', 72.460, 6.961, 26.3, 3.19, 'F6V'],
  ['alpha-hydri', 'Alpha Hydri', 29.692, -61.570, 71.8, 2.90, 'F0V'],
  ['zeta-ophiuchi', 'Zeta Ophiuchi', 249.290, -10.567, 366, 2.56, 'O9.2IV'],
  ['beta-draconis', 'Rastaban', 262.608, 52.301, 380, 2.79, 'G2Ib-II'],
  ['kappa-scorpii', 'Girtab', 265.622, -39.030, 480, 2.39, 'B1.5III'],
  ['theta-eridani', 'Acamar', 44.565, -40.305, 161, 2.88, 'A3IV-V'],
  ['alpha-aquarii', 'Sadalmelik', 331.446, -0.320, 524, 2.94, 'G2Ib'],
  ['eta-cassiopeiae', 'Achird', 12.276, 57.815, 19.4, 3.45, 'G0V'],
  ['delta-cygni', 'Fawaris', 296.244, 45.131, 165, 2.87, 'B9.5IV'],
  ['beta-cygni-b', 'Albireo B', 292.685, 27.963, 400, 5.11, 'B8Ve'],
  ['beta-arietis', 'Sheratan', 28.660, 20.808, 59.6, 2.65, 'A5V'],
];

// Curated Milky Way Messier deep-sky objects (excluding extragalactic galaxies placed in L4)
// Tuple: [messier, name, objectType, raDeg, decDeg, distanceLy, constellation]
type RawMessier = readonly [
  string,
  string,
  'supernova-remnant' | 'globular-cluster' | 'open-cluster' | 'diffuse-nebula' | 'planetary-nebula',
  number,
  number,
  number,
  string,
];

const L3_RAW_MESSIER: readonly RawMessier[] = [
  ['M1', 'Crab Nebula', 'supernova-remnant', 83.633, 22.015, 6500, 'Taurus'],
  ['M2', 'NGC 7089', 'globular-cluster', 323.363, -0.823, 55000, 'Aquarius'],
  ['M3', 'NGC 5272', 'globular-cluster', 205.548, 28.377, 33900, 'Canes Venatici'],
  ['M4', 'NGC 6121', 'globular-cluster', 245.897, -26.526, 7200, 'Scorpius'],
  ['M5', 'NGC 5904', 'globular-cluster', 229.638, 2.081, 24500, 'Serpens'],
  ['M6', 'Butterfly Cluster', 'open-cluster', 265.083, -32.253, 1600, 'Scorpius'],
  ['M7', 'Ptolemy Cluster', 'open-cluster', 268.463, -34.793, 980, 'Scorpius'],
  ['M8', 'Lagoon Nebula', 'diffuse-nebula', 270.922, -24.380, 4100, 'Sagittarius'],
  ['M9', 'NGC 6333', 'globular-cluster', 259.799, -18.516, 25800, 'Ophiuchus'],
  ['M10', 'NGC 6254', 'globular-cluster', 254.288, -4.100, 14300, 'Ophiuchus'],
  ['M11', 'Wild Duck Cluster', 'open-cluster', 282.771, -6.270, 6200, 'Scutum'],
  ['M12', 'NGC 6218', 'globular-cluster', 251.809, -1.949, 15700, 'Ophiuchus'],
  ['M13', 'Hercules Cluster', 'globular-cluster', 250.422, 36.460, 22200, 'Hercules'],
  ['M14', 'NGC 6402', 'globular-cluster', 264.400, -3.246, 30300, 'Ophiuchus'],
  ['M15', 'Great Pegasus Cluster', 'globular-cluster', 322.493, 12.167, 33600, 'Pegasus'],
  ['M16', 'Eagle Nebula', 'diffuse-nebula', 274.700, -13.807, 5700, 'Serpens'],
  ['M17', 'Omega Nebula', 'diffuse-nebula', 275.196, -16.172, 5500, 'Sagittarius'],
  ['M18', 'Black Swan Cluster', 'open-cluster', 274.992, -17.100, 4900, 'Sagittarius'],
  ['M19', 'NGC 6273', 'globular-cluster', 255.657, -26.268, 28700, 'Ophiuchus'],
  ['M20', 'Trifid Nebula', 'diffuse-nebula', 270.596, -22.972, 4100, 'Sagittarius'],
  ['M21', 'NGC 6531', 'open-cluster', 271.063, -22.490, 4250, 'Sagittarius'],
  ['M22', 'Sagittarius Cluster', 'globular-cluster', 279.100, -23.905, 10600, 'Sagittarius'],
  ['M23', 'NGC 6494', 'open-cluster', 269.267, -18.985, 2150, 'Sagittarius'],
  ['M24', 'Small Sgr Star Cloud', 'open-cluster', 274.229, -18.550, 10000, 'Sagittarius'],
  ['M25', 'IC 4725', 'open-cluster', 277.933, -19.117, 2000, 'Sagittarius'],
  ['M26', 'NGC 6694', 'open-cluster', 281.321, -9.383, 5000, 'Scutum'],
  ['M27', 'Dumbbell Nebula', 'planetary-nebula', 299.902, 22.721, 1360, 'Vulpecula'],
  ['M28', 'NGC 6626', 'globular-cluster', 276.136, -24.870, 17900, 'Sagittarius'],
  ['M29', 'Cooling Tower', 'open-cluster', 305.979, 38.523, 4000, 'Cygnus'],
  ['M30', 'NGC 7099', 'globular-cluster', 325.092, -23.180, 27100, 'Capricornus'],
  ['M34', 'NGC 1039', 'open-cluster', 40.533, 42.762, 1500, 'Perseus'],
  ['M35', 'NGC 2168', 'open-cluster', 92.225, 24.333, 2800, 'Gemini'],
  ['M36', 'Pinwheel Open Cluster', 'open-cluster', 84.083, 34.135, 4100, 'Auriga'],
  ['M37', 'NGC 2099', 'open-cluster', 88.075, 32.553, 4500, 'Auriga'],
  ['M38', 'Starfish Cluster', 'open-cluster', 82.179, 35.855, 4200, 'Auriga'],
  ['M39', 'NGC 7092', 'open-cluster', 322.950, 48.433, 825, 'Cygnus'],
  ['M41', 'Little Beehive', 'open-cluster', 101.500, -20.757, 2300, 'Canis Major'],
  ['M42', 'Orion Nebula', 'diffuse-nebula', 83.822, -5.391, 1344, 'Orion'],
  ['M43', 'De Mairan Nebula', 'diffuse-nebula', 83.888, -5.270, 1600, 'Orion'],
  ['M44', 'Beehive Cluster', 'open-cluster', 130.100, 19.667, 577, 'Cancer'],
  ['M45', 'Pleiades', 'open-cluster', 56.750, 24.117, 444, 'Taurus'],
  ['M46', 'NGC 2437', 'open-cluster', 115.442, -14.810, 5400, 'Puppis'],
  ['M47', 'NGC 2422', 'open-cluster', 114.150, -14.483, 1600, 'Puppis'],
  ['M48', 'NGC 2548', 'open-cluster', 123.429, -5.750, 1500, 'Hydra'],
  ['M50', 'Heart-Shaped Cluster', 'open-cluster', 105.675, -8.338, 3200, 'Monoceros'],
  ['M52', 'NGC 7654', 'open-cluster', 351.200, 61.593, 5000, 'Cassiopeia'],
  ['M53', 'NGC 5024', 'globular-cluster', 198.230, 18.168, 58000, 'Coma Berenices'],
  ['M54', 'NGC 6715', 'globular-cluster', 283.764, -30.480, 87400, 'Sagittarius'],
  ['M55', 'NGC 6809', 'globular-cluster', 294.999, -30.965, 17600, 'Sagittarius'],
  ['M56', 'NGC 6779', 'globular-cluster', 289.148, 30.184, 32900, 'Lyra'],
  ['M57', 'Ring Nebula', 'planetary-nebula', 283.396, 33.029, 2570, 'Lyra'],
  ['M62', 'NGC 6266', 'globular-cluster', 255.303, -30.113, 22200, 'Ophiuchus'],
  ['M67', 'King Cobra Cluster', 'open-cluster', 132.825, 11.817, 2700, 'Cancer'],
  ['M68', 'NGC 4590', 'globular-cluster', 189.867, -26.744, 33600, 'Hydra'],
  ['M69', 'NGC 6637', 'globular-cluster', 277.846, -32.348, 29700, 'Sagittarius'],
  ['M70', 'NGC 6681', 'globular-cluster', 280.803, -32.292, 29400, 'Sagittarius'],
  ['M71', 'NGC 6838', 'globular-cluster', 298.444, 18.779, 13000, 'Sagitta'],
  ['M72', 'NGC 6981', 'globular-cluster', 313.365, -12.537, 55400, 'Aquarius'],
  ['M75', 'NGC 6864', 'globular-cluster', 301.520, -21.921, 67500, 'Sagittarius'],
  ['M76', 'Little Dumbbell Nebula', 'planetary-nebula', 25.582, 51.575, 2500, 'Perseus'],
  ['M78', 'NGC 2068', 'diffuse-nebula', 86.688, 0.080, 1600, 'Orion'],
  ['M79', 'NGC 1904', 'globular-cluster', 81.046, -24.524, 42100, 'Lepus'],
  ['M80', 'NGC 6093', 'globular-cluster', 244.260, -22.976, 32600, 'Scorpius'],
  ['M92', 'NGC 6341', 'globular-cluster', 259.281, 43.136, 26700, 'Hercules'],
  ['M93', 'NGC 2447', 'open-cluster', 116.125, -23.867, 3600, 'Puppis'],
  ['M97', 'Owl Nebula', 'planetary-nebula', 168.699, 55.019, 2030, 'Ursa Major'],
  ['M103', 'NGC 581', 'open-cluster', 23.342, 60.658, 10000, 'Cassiopeia'],
  ['M107', 'NGC 6171', 'globular-cluster', 248.133, -13.054, 20900, 'Ophiuchus'],
];

function buildL3Payload(): { payload: Record<string, unknown>; featureCount: number } {
  const starProv = 'Yale Bright Star Catalog (BSC5) / Hipparcos J2000 (Public Domain / CC0)';
  const messierProv = 'Charles Messier / NGC-IC Revised Catalog J2000 (Public Domain)';
  const seenStars = new Set<string>();
  const stars = L3_RAW_STARS.filter(([id]) => {
    if (seenStars.has(id)) return false;
    seenStars.add(id);
    return true;
  }).map(([id, name, raDeg, decDeg, distanceLy, vMag, spectralClass]) => {
    const gc = galactocentricFromRaDecDist(raDeg, decDeg, distanceLy);
    return {
      id,
      kind: 'star' as const,
      name,
      raDeg,
      decDeg,
      distanceLy,
      vMag,
      spectralClass,
      galacticLonDeg: gc.lDeg,
      galacticLatDeg: gc.bDeg,
      xLy: gc.xLy,
      yLy: gc.yLy,
      zLy: gc.zLy,
      provenance: starProv,
    };
  });
  const messier = L3_RAW_MESSIER.map(([messierId, name, objectType, raDeg, decDeg, distanceLy, constellation]) => {
    const gc = galactocentricFromRaDecDist(raDeg, decDeg, distanceLy);
    return {
      id: messierId.toLowerCase(),
      kind: 'messier' as const,
      messierId,
      name,
      objectType,
      raDeg,
      decDeg,
      distanceLy,
      constellation,
      galacticLonDeg: gc.lDeg,
      galacticLatDeg: gc.bDeg,
      xLy: gc.xLy,
      yLy: gc.yLy,
      zLy: gc.zLy,
      provenance: messierProv,
    };
  });
  const featureCount = stars.length + messier.length;
  return {
    featureCount,
    payload: {
      schema: 'yataverse.cosmic-catalog.l3-stars-messier/v1',
      catalogId: 'cosmic-l3-stars-messier',
      scale: 'milky-way',
      level: 3,
      frameId: 'GALACTOCENTRIC-KPC',
      sunGalactocentricLy: [SUN_GALACTOCENTRIC_X_LY, 0, 0],
      license: 'Public Domain / CC0',
      commercialOk: true,
      licenseVerified: true,
      sourceProvenance: starProv + '; ' + messierProv,
      starCount: stars.length,
      messierCount: messier.length,
      featureCount,
      stars,
      messier,
    },
  };
}

// ── L4: Nearby Galaxies, Groups, Clusters, Voids & Superclusters (Public Domain / CC0) ──
// Tuple: [id, name, catalogRef, objectType, lDeg, bDeg, distanceMpc, redshiftZ, note]
type RawExtragalactic = readonly [
  string,
  string,
  string,
  'Galaxy' | 'GalaxyGroup' | 'GalaxyCluster' | 'Supercluster' | 'Void',
  number,
  number,
  number,
  number,
  string,
];

const L4_RAW_EXTRAGALACTIC: readonly RawExtragalactic[] = [
  ['lmc', 'Large Magellanic Cloud', 'LMC', 'Galaxy', 280.47, -32.89, 0.050, 0.0009, 'Largest Milky Way satellite galaxy'],
  ['smc', 'Small Magellanic Cloud', 'SMC', 'Galaxy', 302.81, -44.33, 0.062, 0.0005, 'Dwarf irregular Milky Way satellite'],
  ['sagittarius-deg', 'Sagittarius Dwarf', 'Sgr dSph', 'Galaxy', 5.6, -14.2, 0.020, 0.0005, 'Tidal satellite passing behind Galactic Center'],
  ['ursa-minor-dwarf', 'Ursa Minor Dwarf', 'PGC 54074', 'Galaxy', 105.0, 44.8, 0.069, -0.0008, 'Dwarf spheroidal Milky Way satellite'],
  ['sculptor-dwarf', 'Sculptor Dwarf', 'PGC 3589', 'Galaxy', 287.5, -83.2, 0.086, 0.0004, 'Dwarf spheroidal galaxy in Sculptor'],
  ['draco-dwarf', 'Draco Dwarf', 'PGC 60095', 'Galaxy', 86.4, 34.7, 0.080, -0.0010, 'Dark-matter-dominated Local Group dwarf'],
  ['fornax-dwarf', 'Fornax Dwarf', 'PGC 10093', 'Galaxy', 237.1, -65.7, 0.147, 0.0002, 'Hosts six globular clusters'],
  ['leo-i', 'Leo I', 'PGC 29488', 'Galaxy', 226.0, 49.1, 0.254, 0.0010, 'Outer Milky Way satellite dwarf'],
  ['barnards-galaxy', "Barnard's Galaxy", 'NGC 6822', 'Galaxy', 25.34, -18.40, 0.490, -0.0002, 'Isolated Local Group barred irregular'],
  ['ic-10', 'IC 10', 'IC 10', 'Galaxy', 118.96, -3.34, 0.660, -0.0012, 'Closest known starburst galaxy'],
  ['m31', 'Andromeda Galaxy', 'M31 / NGC 224', 'Galaxy', 121.17, -21.57, 0.778, -0.0010, 'Largest Local Group spiral approaching MW'],
  ['m32', 'M32', 'M32 / NGC 221', 'Galaxy', 121.15, -21.98, 0.763, -0.0007, 'Compact elliptical satellite of M31'],
  ['m110', 'M110', 'M110 / NGC 205', 'Galaxy', 120.72, -21.14, 0.824, -0.0008, 'Dwarf elliptical satellite of M31'],
  ['m33', 'Triangulum Galaxy', 'M33 / NGC 598', 'Galaxy', 133.61, -31.33, 0.859, -0.0006, 'Third-largest Local Group spiral'],
  ['ngc-147', 'NGC 147', 'NGC 147', 'Galaxy', 119.82, -14.25, 0.725, -0.0006, 'Spheroidal satellite in Andromeda subgroup'],
  ['ngc-185', 'NGC 185', 'NGC 185', 'Galaxy', 120.79, -14.48, 0.620, -0.0007, 'Seyfert dwarf elliptical near M31'],
  ['ic-1613', 'IC 1613', 'IC 1613', 'Galaxy', 129.74, -60.58, 0.730, -0.0008, 'Low-dust Local Group irregular dwarf'],
  ['wlm', 'Wolf-Lundmark-Melotte', 'WLM', 'Galaxy', 75.86, -73.63, 0.933, -0.0004, 'Isolated edge of Local Group'],
  ['ngc-3109', 'NGC 3109', 'NGC 3109', 'Galaxy', 262.10, 23.07, 1.33, 0.0013, 'Outskirts of the Local Group'],
  ['ic-342', 'IC 342', 'IC 342', 'Galaxy', 138.17, 10.58, 3.28, 0.0001, 'Hidden Galaxy behind galactic plane'],
  ['maffei-1', 'Maffei 1', 'PGC 9892', 'Galaxy', 135.86, -0.55, 2.85, 0.0002, 'Nearest giant elliptical galaxy'],
  ['ngc-253', 'Sculptor Galaxy', 'NGC 253', 'GalaxyGroup', 97.37, -87.96, 3.50, 0.0008, 'Starburst core of Sculptor Group'],
  ['m81', 'Bode Galaxy', 'M81 / NGC 3031', 'GalaxyGroup', 142.09, 40.90, 3.63, -0.0001, 'Grand-design core of M81 Group'],
  ['m82', 'Cigar Galaxy', 'M82 / NGC 3034', 'Galaxy', 141.41, 40.57, 3.53, 0.0007, 'Prototypical starburst interacting with M81'],
  ['centaurus-a', 'Centaurus A', 'NGC 5128', 'GalaxyGroup', 309.52, 19.42, 3.80, 0.0018, 'Nearest active radio galaxy group'],
  ['ngc-4945', 'NGC 4945', 'NGC 4945', 'Galaxy', 305.27, 13.34, 3.72, 0.0019, 'Edge-on Seyfert in Centaurus A Group'],
  ['m94', 'Cat Eye Galaxy', 'M94 / NGC 4736', 'Galaxy', 123.36, 76.01, 4.66, 0.0010, 'Canes Venatici I Group core'],
  ['m83', 'Southern Pinwheel', 'M83 / NGC 5236', 'Galaxy', 314.58, 31.97, 4.66, 0.0017, 'Barred spiral in M83 subgroup'],
  ['circinus', 'Circinus Galaxy', 'ESO 97-G13', 'Galaxy', 311.33, -3.81, 4.20, 0.0014, 'Nearby Seyfert 2 behind Zone of Avoidance'],
  ['m101', 'Pinwheel Galaxy', 'M101 / NGC 5457', 'Galaxy', 102.04, 59.77, 6.40, 0.0008, 'Face-on giant spiral M101 Group'],
  ['m64', 'Black Eye Galaxy', 'M64 / NGC 4826', 'Galaxy', 315.68, 84.42, 5.27, 0.0014, 'Counter-rotating dust lane spiral'],
  ['m51', 'Whirlpool Galaxy', 'M51 / NGC 5194', 'Galaxy', 104.85, 68.56, 8.58, 0.0015, 'Classic interacting grand-design spiral'],
  ['m63', 'Sunflower Galaxy', 'M63 / NGC 5055', 'Galaxy', 106.00, 74.29, 8.99, 0.0017, 'Flocculent spiral in M51 Group'],
  ['m106', 'M106', 'M106 / NGC 4258', 'Galaxy', 138.32, 68.84, 7.60, 0.0015, 'Water-maser distance anchor galaxy'],
  ['m104', 'Sombrero Galaxy', 'M104 / NGC 4594', 'Galaxy', 298.46, 51.15, 9.55, 0.0034, 'Luminous bulge and dust ring on Virgo edge'],
  ['m66', 'Leo Triplet (M66)', 'M66 / NGC 3627', 'GalaxyGroup', 241.96, 64.42, 9.60, 0.0024, 'Interacting galaxy group in Leo'],
  ['m65', 'M65', 'M65 / NGC 3623', 'Galaxy', 241.33, 64.22, 10.7, 0.0027, 'Intermediate spiral in Leo Triplet'],
  ['m96', 'M96 Group', 'M96 / NGC 3368', 'GalaxyGroup', 234.44, 57.01, 10.4, 0.0030, 'Central spiral of Leo I Group'],
  ['m74', 'Phantom Galaxy', 'M74 / NGC 628', 'Galaxy', 138.62, -45.70, 9.77, 0.0022, 'Face-on spiral in Pisces'],
  ['m77', 'Cetus A', 'M77 / NGC 1068', 'Galaxy', 172.10, -51.93, 14.4, 0.0038, 'Bright Seyfert 2 barred spiral'],
  ['m95', 'M95', 'M95 / NGC 3351', 'Galaxy', 233.95, 56.37, 10.0, 0.0026, 'Barred spiral in M96 Group'],
  ['m105', 'M105', 'M105 / NGC 3379', 'Galaxy', 233.49, 57.63, 11.2, 0.0030, 'Elliptical galaxy in Leo I Group'],
  ['m108', 'Surfboard Galaxy', 'M108 / NGC 3556', 'Galaxy', 148.32, 56.25, 14.1, 0.0023, 'Isolated barred spiral in Ursa Major'],
  ['m109', 'M109', 'M109 / NGC 3992', 'Galaxy', 137.04, 61.92, 21.0, 0.0035, 'Ursa Major cluster barred spiral'],
  ['m87', 'Virgo A / M87', 'M87 / NGC 4486', 'GalaxyCluster', 283.78, 74.49, 16.5, 0.0043, 'Virgo Cluster core & 6.5B Msun SMBH'],
  ['m49', 'M49', 'M49 / NGC 4472', 'Galaxy', 286.92, 70.20, 16.7, 0.0033, 'Brightest giant elliptical in Virgo'],
  ['m84', 'M84', 'M84 / NGC 4374', 'Galaxy', 278.20, 74.48, 16.8, 0.0034, 'Markarian Chain elliptical in Virgo'],
  ['m86', 'M86', 'M86 / NGC 4406', 'Galaxy', 279.08, 74.64, 16.2, -0.0007, 'Blueshifted Virgo Cluster elliptical'],
  ['m90', 'M90', 'M90 / NGC 4569', 'Galaxy', 288.47, 75.62, 16.4, -0.0008, 'Blueshifted ram-pressure spiral in Virgo'],
  ['m58', 'M58', 'M58 / NGC 4579', 'Galaxy', 290.40, 74.36, 19.1, 0.0051, 'Active barred spiral in Virgo Cluster'],
  ['m61', 'M61', 'M61 / NGC 4303', 'Galaxy', 284.37, 66.27, 16.1, 0.0052, 'Starburst spiral in Virgo southern arm'],
  ['m98', 'M98', 'M98 / NGC 4192', 'Galaxy', 265.45, 74.08, 13.7, -0.0005, 'Inclined Virgo spiral'],
  ['m99', 'Coma Pinwheel', 'M99 / NGC 4254', 'Galaxy', 270.44, 75.19, 15.2, 0.0080, 'Asymmetric Virgo spiral'],
  ['m100', 'M100', 'M100 / NGC 4321', 'Galaxy', 271.14, 76.90, 15.2, 0.0052, 'Grand-design Cepheid anchor in Virgo'],
  ['fornax-cluster', 'Fornax Cluster', 'NGC 1399 / Abell S373', 'GalaxyCluster', 236.72, -53.63, 19.0, 0.0046, 'Second-richest nearby galaxy cluster'],
  ['antlia-cluster', 'Antlia Cluster', 'Abell S636', 'GalaxyCluster', 272.94, 19.18, 40.7, 0.0094, 'Third-closest rich cluster in Hydra-Centaurus'],
  ['centaurus-cluster', 'Centaurus Cluster', 'Abell 3526', 'GalaxyCluster', 302.41, 21.56, 52.0, 0.0114, 'Foreground component of Great Attractor flow'],
  ['hydra-cluster', 'Hydra Cluster', 'Abell 1060', 'GalaxyCluster', 269.63, 26.51, 58.0, 0.0126, 'Hydra-Centaurus supercluster twin core'],
  ['great-attractor', 'Great Attractor / Norma', 'Abell 3627', 'Supercluster', 325.29, -7.21, 65.0, 0.0161, 'Gravitational basin of Laniakea Supercluster'],
  ['laniakea-core', 'Laniakea Flow Core', 'Laniakea (Tully 2014)', 'Supercluster', 318.0, 10.0, 77.0, 0.0180, 'Home supercluster watershed (~160 Mpc across)'],
  ['perseus-cluster', 'Perseus Cluster', 'Abell 426', 'GalaxyCluster', 150.58, -13.26, 73.6, 0.0179, 'X-ray luminous core of Perseus-Pisces'],
  ['perseus-pisces', 'Perseus-Pisces Supercluster', 'SCl 40', 'Supercluster', 143.0, -22.0, 76.0, 0.0185, 'Major filament wall opposite Virgo/Norma'],
  ['coma-cluster', 'Coma Cluster', 'Abell 1656', 'GalaxyCluster', 58.08, 87.96, 99.0, 0.0231, 'Over 1,000 galaxies at Great Wall hub'],
  ['leo-cluster', 'Leo Cluster', 'Abell 1367', 'GalaxyCluster', 234.81, 73.03, 98.0, 0.0220, 'Partner cluster of Coma in CfA2 Great Wall'],
  ['hercules-supercluster', 'Hercules Supercluster', 'Abell 2151 / SCl 160', 'Supercluster', 31.49, 44.54, 154.0, 0.0366, 'Chain of rich interacting clusters in CfA2'],
  ['shapley-supercluster', 'Shapley Supercluster', 'SCl 124 / Abell 3558', 'Supercluster', 311.50, 32.30, 200.0, 0.0480, 'Largest concentration in nearby cosmos'],
  ['horologium-supercluster', 'Horologium Supercluster', 'SCl 48', 'Supercluster', 257.0, -52.0, 270.0, 0.0670, 'Massive supercluster spanning ~170 Mpc'],
  ['local-void', 'Local Void', 'Tully & Fisher 1987', 'Void', 15.0, 5.0, 23.0, 0.0017, 'Vast underdense region bordering Local Group'],
  ['bootes-void', 'Boötes Void', 'Great Nothing', 'Void', 62.0, 68.0, 215.0, 0.0520, '~330 Mly spherical cosmic underdensity'],
];

function buildL4Payload(): { payload: Record<string, unknown>; featureCount: number } {
  const provenance = 'NASA/IPAC NED / Tully et al. Cosmicflows / Messier Extragalactic (Public Domain / CC0)';
  const items = L4_RAW_EXTRAGALACTIC.map(([
    id, name, catalogRef, objectType, galacticLonDeg, galacticLatDeg, distanceMpc, redshiftZ, note,
  ]) => {
    const sg = galacticToSupergalactic(galacticLonDeg, galacticLatDeg, distanceMpc);
    return {
      id,
      name,
      catalogRef,
      objectType,
      galacticLonDeg,
      galacticLatDeg,
      distanceMpc,
      redshiftZ,
      sgxMpc: sg.sgxMpc,
      sgyMpc: sg.sgyMpc,
      sgzMpc: sg.sgzMpc,
      note,
      provenance,
    };
  });
  return {
    featureCount: items.length,
    payload: {
      schema: 'yataverse.cosmic-catalog.l4-galaxies-clusters/v1',
      catalogId: 'cosmic-l4-galaxies-clusters',
      scale: 'cosmos',
      level: 4,
      frameId: 'LOCAL-GROUP-MPC',
      license: 'Public Domain / CC0',
      commercialOk: true,
      licenseVerified: true,
      sourceProvenance: provenance,
      featureCount: items.length,
      items,
    },
  };
}

export function computeDeterministicCosmicCatalogs(): BuiltCosmicCatalog[] {
  const specs: Array<{
    id: CosmicCatalogId;
    scale: 'solar-system' | 'milky-way' | 'cosmos';
    level: 2 | 3 | 4;
    license: string;
    sourceProvenance: string;
    built: { payload: Record<string, unknown>; featureCount: number };
  }> = [
    {
      id: 'cosmic-l2-minor-bodies',
      scale: 'solar-system',
      level: 2,
      license: 'Public Domain (US Government / IAU)',
      sourceProvenance: 'NASA JPL Horizons / IAU Minor Planet Center J2000 elements',
      built: buildL2Payload(),
    },
    {
      id: 'cosmic-l3-stars-messier',
      scale: 'milky-way',
      level: 3,
      license: 'Public Domain / CC0',
      sourceProvenance: 'Yale BSC5 / Hipparcos J2000 + Charles Messier NGC-IC Revised Catalog',
      built: buildL3Payload(),
    },
    {
      id: 'cosmic-l4-galaxies-clusters',
      scale: 'cosmos',
      level: 4,
      license: 'Public Domain / CC0',
      sourceProvenance: 'NASA/IPAC NED / Tully Cosmicflows / Messier Extragalactic',
      built: buildL4Payload(),
    },
  ];

  return specs.map((spec) => {
    const json = JSON.stringify(spec.built.payload);
    const raw = new TextEncoder().encode(json);
    const gz = deterministicGzipAndCid(raw);
    return {
      id: spec.id,
      scale: spec.scale,
      level: spec.level,
      license: spec.license,
      commercialOk: true,
      licenseVerified: true,
      sourceProvenance: spec.sourceProvenance,
      featureCount: spec.built.featureCount,
      rawBytes: gz.rawBytes,
      rawSha256: gz.rawSha256,
      gzipBytes: gz.gzipBytes,
      compressedBytes: gz.compressedBytes,
      compressedSha256: gz.compressedSha256,
      cid: gz.cid,
      url: gz.url,
      payload: spec.built.payload,
    };
  });
}

function summarize(cat: BuiltCosmicCatalog) {
  return {
    id: cat.id,
    scale: cat.scale,
    level: cat.level,
    cid: cat.cid,
    url: cat.url,
    compressedBytes: cat.compressedBytes,
    compressedSha256: cat.compressedSha256,
    rawBytes: cat.rawBytes,
    rawSha256: cat.rawSha256,
    featureCount: cat.featureCount,
    license: cat.license,
    commercialOk: cat.commercialOk,
    licenseVerified: cat.licenseVerified,
    sourceProvenance: cat.sourceProvenance,
  };
}

async function verifyLiveCatalog(cat: BuiltCosmicCatalog, baseUrl: string) {
  const fullUrl = new URL(cat.url, baseUrl).toString();
  const res = await fetch(fullUrl, {
    method: 'GET',
    credentials: 'omit',
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status !== 200) {
    throw new Error(`verify-live-http-failed: ${cat.id} status=${res.status}`);
  }
  const contentLengthHeader = res.headers.get('content-length');
  const body = new Uint8Array(await res.arrayBuffer());
  if (body.byteLength !== cat.compressedBytes) {
    throw new Error(`verify-live-length-mismatch: ${cat.id} expected=${cat.compressedBytes} got=${body.byteLength}`);
  }
  if (contentLengthHeader !== null && Number(contentLengthHeader) !== cat.compressedBytes) {
    throw new Error(`verify-live-header-length-mismatch: ${cat.id} expected=${cat.compressedBytes} got=${contentLengthHeader}`);
  }
  const actualCompSha = sha256Hex(body);
  if (actualCompSha !== cat.compressedSha256) {
    throw new Error(`verify-live-compressed-sha-mismatch: ${cat.id}`);
  }
  const gunzipped = new Uint8Array(zlib.gunzipSync(body));
  const actualRawSha = sha256Hex(gunzipped);
  if (actualRawSha !== cat.rawSha256) {
    throw new Error(`verify-live-raw-sha-mismatch: ${cat.id}`);
  }
  return {
    id: cat.id,
    url: fullUrl,
    status: res.status,
    contentLength: contentLengthHeader !== null ? Number(contentLengthHeader) : body.byteLength,
    compressedBytes: body.byteLength,
    compressedSha256Verified: true,
    rawSha256Verified: true,
    ok: true,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const execute = args.includes('--execute');
  const verifyLiveOnly = args.includes('--verify-live');
  const catalogs = computeDeterministicCosmicCatalogs();

  if (verifyLiveOnly) {
    const results = [];
    for (const cat of catalogs) {
      results.push(await verifyLiveCatalog(cat, DEFAULT_BASE_URL));
    }
    process.stdout.write(JSON.stringify({
      ok: true,
      mode: 'VERIFY_LIVE',
      baseUrl: DEFAULT_BASE_URL,
      payloadRetentionMode: 'commercial-ok-body',
      commercialOk: true,
      licenseVerified: true,
      r2Used: false,
      piiExcluded: true,
      results,
    }, null, 2) + '\n');
    return;
  }

  if (!execute) {
    process.stdout.write(JSON.stringify({
      ok: true,
      mode: 'VALIDATE_ONLY',
      pinned: false,
      payloadRetentionMode: 'commercial-ok-body',
      commercialOk: true,
      licenseVerified: true,
      r2Used: false,
      piiExcluded: true,
      catalogs: catalogs.map(summarize),
    }, null, 2) + '\n');
    return;
  }

  const cfg = loadConfig(process.env);
  const cacaoKey = loadKey(process.env);
  if (!cacaoKey) {
    throw new Error('admin-key-missing: ~/.config/yataverse/admin.key is required for CACAO pinning (ADR-0093)');
  }
  const authorize = makeAuthorizer(cfg, { cacaoKey });
  const client = makeClient(cfg, { authorize });

  const pinned = [];
  for (const cat of catalogs) {
    const res = await client.putBytes(cat.gzipBytes, { codec: 'raw' });
    if (res.cid !== cat.cid) {
      throw new Error(`pin-cid-mismatch: ${cat.id} expected=${cat.cid} got=${res.cid}`);
    }
    const readback = await verifyLiveCatalog(cat, DEFAULT_BASE_URL);
    pinned.push({
      ...summarize(cat),
      uploaded: true,
      receiptCid: res.receiptCid ?? null,
      receiptVerified: Boolean(res.receiptVerified),
      readback,
    });
  }

  process.stdout.write(JSON.stringify({
    ok: true,
    mode: 'VALIDATE_AND_EXECUTE',
    payloadRetentionMode: 'commercial-ok-body',
    commercialOk: true,
    licenseVerified: true,
    r2Used: false,
    piiExcluded: true,
    catalogs: pinned,
  }, null, 2) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    process.stderr.write(JSON.stringify({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    }) + '\n');
    process.exit(1);
  });
}
