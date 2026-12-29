// AWAI-4749 + AWAI-4751: Scale-gated 3D OrbitView celestial chart renderer for L1 Earth–Moon,
// L2 Solar System (+ /ipfs minor bodies), L3 Milky Way (+ /ipfs stars & Messier), and
// L4 Cosmos (+ /ipfs galaxies, clusters & voids).
// Mounted STRICTLY when activeScale !== 'earth'. Reuses the parent's deck.gl 9.4.2
// runtime so canvases === 1 across every scale. Sumi & Washi Paper + Night Ink themes.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentType, ReactElement } from 'react';
import type {
  CosmicScaleFrameResult,
  CosmicScaleId,
  CosmosFrameData,
  EarthMoonFrameData,
  EpistemicStatus,
  MilkyWayFrameData,
  SolarSystemFrameData,
} from '../../../ontology/cosmic-frame/cosmic-ephemeris.mts';
import type { YataverseTheme } from '../atg/theme.mjs';
import { computeOrbitFitZoom, layoutLabelBoxes } from '../atg/view-fit.mjs';
import {
  evaluateMinorBodiesAtEpoch,
  type EvaluatedMinorBody,
  type L3MessierItem,
  type L3StarItem,
  type L4GalaxyItem,
  type LoadedCosmicCatalog,
} from './cosmic-catalog-loader.mts';

export interface SelectedCosmicObject {
  readonly id: string;
  readonly name: string;
  readonly objectType: string;
  readonly rid: string;
  readonly frameId: string;
  readonly scale: CosmicScaleId;
  readonly epistemicStatus: EpistemicStatus;
  readonly coordinatesLabel: string;
  readonly metrics: ReadonlyArray<readonly [string, string]>;
  readonly note: string;
  readonly provenance: string;
  readonly childScale: CosmicScaleId | null;
  readonly parentScale: CosmicScaleId | null;
  readonly ipfsCid?: string;
  readonly ipfsUrl?: string;
  readonly compressedSha256?: string;
  readonly rawSha256?: string;
  readonly catalogVerified?: boolean;
}

type DeckLayersMap = Record<string, new (props: Record<string, unknown>) => unknown>;
type DeckCoreMap = Record<string, unknown>;
type Vec3 = [number, number, number];

export interface CosmicScaleSceneProps {
  readonly frameResult: CosmicScaleFrameResult;
  readonly theme: YataverseTheme;
  readonly webGlOk: boolean;
  readonly DeckGLComponent: ComponentType<Record<string, unknown>> | null;
  readonly layersModule: DeckLayersMap | null;
  readonly coreModule: DeckCoreMap | null;
  readonly selectedId: string | null;
  readonly resetNonce: number;
  readonly entryZoomOffset?: number;
  readonly spaceWeatherLine?: string | null;
  readonly onOrbitZoomChange?: (zoom: number, fitZoom: number) => void;
  readonly catalog?: LoadedCosmicCatalog | null;
  readonly catalogStatus?: 'idle' | 'loading' | 'ready' | 'error';
  readonly catalogError?: string | null;
  readonly onSelectObject: (obj: SelectedCosmicObject) => void;
  readonly onWebGlError: () => void;
}

const ECI_MOON_VISUAL_RADIUS = 112;
const ECI_DIST_SCALE = ECI_MOON_VISUAL_RADIUS / 384_400;
const GAL_SCALE = 7.2; // 16.5 kpc → 118.8 scene units
const LY_TO_KPC = 1 / 3261.56;
const PLANET_R35_DISPLAY = Math.pow(35, 0.56) * 18.5;

const FEATURED_L2_LABELS = new Set(['pluto', 'eris', 'halley']);
const FEATURED_L3_MESSIER_LABELS = new Set(['m13']);
const FEATURED_L4_LABELS = new Set(['fornax-cluster', 'coma-cluster', 'bootes-void']);

function compressAuPoint(p: Readonly<Vec3>): Vec3 {
  const r = Math.hypot(p[0], p[1], p[2]);
  if (r <= 1e-9) return [0, 0, 0];
  const rDisp = r <= 35
    ? Math.pow(r, 0.56) * 18.5
    : PLANET_R35_DISPLAY + Math.log10(1 + (r - 35) / 10) * 28;
  const s = rDisp / r;
  return [p[0] * s, p[1] * s, p[2] * s];
}

function compressMpcPoint(p: Readonly<Vec3>): Vec3 {
  const r = Math.hypot(p[0], p[1], p[2]);
  if (r <= 1e-9) return [0, 0, 0];
  const rDisp = Math.log10(1 + r * 20) * 34;
  const s = rDisp / r;
  return [p[0] * s, p[1] * s, p[2] * s];
}

function galacticSphericalToVec3(lDeg: number, bDeg: number, r: number): Vec3 {
  const lr = (lDeg * Math.PI) / 180;
  const br = (bDeg * Math.PI) / 180;
  const cosB = Math.cos(br);
  return [r * cosB * Math.cos(lr), r * cosB * Math.sin(lr), r * Math.sin(br)];
}

function rotateGalacticOffset(
  star: Pick<L3StarItem | L3MessierItem, 'galacticLonDeg' | 'galacticLatDeg' | 'distanceLy'>,
  solarPosKpc: Readonly<Vec3>,
  deltaMyr: number,
): Vec3 {
  const distKpc = star.distanceLy * LY_TO_KPC;
  const [dx0, dy0, dz0] = galacticSphericalToVec3(star.galacticLonDeg, star.galacticLatDeg, distKpc);
  // Rotate local starfield in lockstep with the Sun's 225 Myr galactic orbital phase.
  const angle = (-2 * Math.PI * deltaMyr) / 225;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const dx = dx0 * c - dy0 * s;
  const dy = dx0 * s + dy0 * c;
  return [
    (solarPosKpc[0] + dx) * GAL_SCALE,
    (solarPosKpc[1] + dy) * GAL_SCALE,
    (solarPosKpc[2] + dz0) * GAL_SCALE,
  ];
}

function buildCircleRing(radius: number, z = 0, segments = 72): Vec3[] {
  const pts: Vec3[] = [];
  for (let i = 0; i <= segments; i += 1) {
    const a = (i / segments) * Math.PI * 2;
    pts.push([Math.cos(a) * radius, Math.sin(a) * radius, z]);
  }
  return pts;
}

function fmtNum(v: number, digits = 2): string {
  return v.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function fmtVec(v: Readonly<Vec3>, unit: string, digits = 2): string {
  return `(${v[0].toFixed(digits)}, ${v[1].toFixed(digits)}, ${v[2].toFixed(digits)}) ${unit}`;
}

function spectralStarColor(spectralClass: string, isNight: boolean): [number, number, number, number] {
  const cls = spectralClass.trim().toUpperCase()[0] ?? 'G';
  if (cls === 'O' || cls === 'B') return isNight ? [147, 197, 253, 225] : [37, 99, 235, 200];
  if (cls === 'A') return isNight ? [226, 232, 240, 225] : [51, 65, 85, 195];
  if (cls === 'F' || cls === 'G') return isNight ? [253, 224, 71, 215] : [180, 83, 9, 195];
  if (cls === 'K' || cls === 'M') return isNight ? [251, 146, 60, 215] : [185, 56, 21, 185];
  return isNight ? [196, 181, 253, 210] : [109, 40, 217, 190];
}

function minorBodyColor(
  bodyClass: EvaluatedMinorBody['bodyClass'],
  isNight: boolean,
): [number, number, number, number] {
  switch (bodyClass) {
    case 'dwarf-planet':
      return isNight ? [251, 146, 60, 245] : [185, 56, 21, 235];
    case 'comet':
      return isNight ? [45, 212, 191, 245] : [15, 118, 110, 235];
    case 'tno':
    case 'centaur':
      return isNight ? [167, 139, 250, 235] : [109, 40, 217, 225];
    case 'neo':
      return isNight ? [248, 113, 113, 240] : [153, 27, 27, 230];
    default:
      return isNight ? [148, 163, 184, 225] : [87, 83, 78, 220];
  }
}

export function listCosmicSelectableObjects(
  result: CosmicScaleFrameResult,
): readonly SelectedCosmicObject[] {
  const frameId = result.frame.frameId;
  if (result.data.kind === 'earth-moon') {
    const d = result.data;
    return [
      {
        id: d.earth.id,
        name: d.earth.name,
        objectType: d.earth.objectType,
        rid: d.earth.rid,
        frameId,
        scale: 'earth-moon',
        epistemicStatus: d.earth.epistemicStatus,
        coordinatesLabel: fmtVec(d.earth.positionKm, 'km', 0),
        metrics: [
          ['Radius', '6,371 km'],
          ['Axial Tilt', `${d.earth.axialTiltDeg.toFixed(4)}°`],
          ['GMST', `${d.earth.gmstDeg.toFixed(2)}°`],
          ['Orbital Shells', 'LEO 400 / MEO 20,200 / GEO 35,786 km'],
        ],
        note: 'Geocentric origin of the GCRS-ECI reference frame.',
        provenance: 'IAU nominal Earth parameters (observed-catalog)',
        childScale: 'earth',
        parentScale: 'solar-system',
      },
      {
        id: d.moon.id,
        name: d.moon.name,
        objectType: d.moon.objectType,
        rid: d.moon.rid,
        frameId,
        scale: 'earth-moon',
        epistemicStatus: d.moon.epistemicStatus,
        coordinatesLabel: fmtVec(d.moon.positionKm, 'km', 0),
        metrics: [
          ['Distance', `${fmtNum(d.moon.distanceKm, 0)} km`],
          ['Phase', `${d.moon.phaseLabel} (${d.moon.illuminationPct.toFixed(1)}%)`],
          ['Lunar Age', `${d.moon.lunarAgeDays.toFixed(2)} d`],
          ['Inclination', `${d.moon.inclinationDeg.toFixed(3)}°`],
          ['Tidal Index', `${d.moon.tidalAlignmentIndex.toFixed(3)} (1=spring)`],
        ],
        note: 'Simplified analytical ELP2000 lunar orbit (not JPL DE440 precision).',
        provenance: 'ontology/cosmic-frame/cosmic-ephemeris.mts (analytical-kepler)',
        childScale: null,
        parentScale: 'solar-system',
      },
      ...d.orbitalShells.map((shell): SelectedCosmicObject => ({
        id: shell.id,
        name: shell.name,
        objectType: 'OrbitalShell',
        rid: `ri.ontology.yataverse.cosmic.earth-moon.shell-${shell.id}`,
        frameId,
        scale: 'earth-moon',
        epistemicStatus: shell.epistemicStatus,
        coordinatesLabel: `r = ${fmtNum(shell.radiusKm, 0)} km`,
        metrics: [
          ['Altitude', `${fmtNum(shell.altitudeKm, 0)} km`],
          ['Radius', `${fmtNum(shell.radiusKm, 0)} km`],
        ],
        note: shell.description,
        provenance: 'Standard orbital regime definitions (observed-catalog)',
        childScale: null,
        parentScale: 'solar-system',
      })),
    ];
  }
  if (result.data.kind === 'solar-system') {
    const d = result.data;
    return [
      {
        id: d.sun.id,
        name: d.sun.name,
        objectType: d.sun.objectType,
        rid: d.sun.rid,
        frameId,
        scale: 'solar-system',
        epistemicStatus: d.sun.epistemicStatus,
        coordinatesLabel: '(0.000, 0.000, 0.000) AU',
        metrics: [
          ['Radius', '696,340 km'],
          ['Earth Season', d.earthSeasonLabel],
        ],
        note: 'Heliocentric origin of the SSB-ECLIPTIC-J2000 approximate frame.',
        provenance: 'IAU nominal solar constants (observed-catalog)',
        childScale: null,
        parentScale: 'milky-way',
      },
      ...d.planets.map((p): SelectedCosmicObject => ({
        id: p.id,
        name: p.name,
        objectType: p.objectType,
        rid: p.rid,
        frameId,
        scale: 'solar-system',
        epistemicStatus: p.epistemicStatus,
        coordinatesLabel: fmtVec(p.positionAu, 'AU', 3),
        metrics: [
          ['Helio. Dist.', `${p.distanceAu.toFixed(3)} AU`],
          ['Semi-major a', `${p.semiMajorAxisAu.toFixed(4)} AU`],
          ['Eccentricity', p.eccentricity.toFixed(5)],
          ['Inclination', `${p.inclinationDeg.toFixed(3)}°`],
          ['Orbital Period', `${fmtNum(p.orbitalPeriodDays, 1)} d`],
          ['Helio. Lon.', `${p.heliocentricLonDeg.toFixed(2)}°`],
        ],
        note: 'Computed from Standish / JPL Table 1 J2000 Keplerian elements + century rates (5-iter Newton solver).',
        provenance: 'ontology/cosmic-frame/cosmic-ephemeris.mts (analytical-kepler)',
        childScale: p.childScale,
        parentScale: p.parentScale,
      })),
    ];
  }
  if (result.data.kind === 'milky-way') {
    const d = result.data;
    return d.landmarks.map((lm): SelectedCosmicObject => ({
      id: lm.id,
      name: lm.name,
      objectType: lm.objectType,
      rid: lm.rid,
      frameId,
      scale: 'milky-way',
      epistemicStatus: lm.epistemicStatus,
      coordinatesLabel: fmtVec(lm.positionKpc, 'kpc', 3),
      metrics: [
        ['Galactocentric r', `${lm.distanceFromCenterKpc.toFixed(3)} kpc`],
        ['Solar Orbit Period', '225 Myr (~230 km/s)'],
        ['Time Offset', `${d.deltaMyr >= 0 ? '+' : ''}${d.deltaMyr.toFixed(1)} Myr`],
        ['Galactic Years', `${d.galacticYearsElapsed >= 0 ? '+' : ''}${d.galacticYearsElapsed.toFixed(3)}`],
      ],
      note: lm.note,
      provenance: 'GRAVITY 2019 r0=8.178 kpc + schematic spiral arms',
      childScale: lm.childScale,
      parentScale: lm.parentScale,
    }));
  }
  if (result.data.kind === 'cosmos') {
    const d = result.data;
    return d.nodes.map((node): SelectedCosmicObject => ({
      id: node.id,
      name: node.name,
      objectType: node.objectType,
      rid: node.rid,
      frameId,
      scale: 'cosmos',
      epistemicStatus: node.epistemicStatus,
      coordinatesLabel: fmtVec(node.projectedPositionMpc, 'Mpc', 2),
      metrics: [
        ['Catalog Dist.', `${node.distanceMpc.toFixed(3)} Mpc`],
        ['Projected Dist.', `${node.projectedDistanceMpc.toFixed(3)} Mpc`],
        ['Galactic (l, b)', `${node.galacticLonDeg.toFixed(1)}°, ${node.galacticLatDeg.toFixed(1)}°`],
        ['Cosmic Age', `${d.cosmicAgeGyr.toFixed(3)} Gyr`],
        ['Hubble H0', `${d.hubbleConstantKmSMpc} km/s/Mpc`],
      ],
      note: node.note,
      provenance: 'Planck 2018 & Local Group / Laniakea catalog',
      childScale: node.childScale,
      parentScale: node.parentScale,
    }));
  }
  return [];
}

function buildLegendInfo(
  result: CosmicScaleFrameResult,
  catalog?: LoadedCosmicCatalog | null,
  catalogStatus?: 'idle' | 'loading' | 'ready' | 'error',
): {
  title: string;
  subtitle: string;
  detail: string;
  catalogLine: string | null;
} {
  const catalogLine = catalog && catalog.verified
    ? `/ipfs/${catalog.cid.slice(0, 14)}… · ${catalog.featureCount} items · SHA-256 ✓ (2-pin)`
    : catalogStatus === 'loading'
      ? 'Verifying /ipfs catalog SHA-256…'
      : catalogStatus === 'error'
        ? 'Catalog integrity check failed'
        : null;

  if (result.data.kind === 'earth-moon') {
    return {
      title: 'L1 Earth–Moon · GCRS-ECI',
      subtitle: 'km · analytical-kepler (ELP2000 simplified)',
      detail: `Moon ${fmtNum(result.data.moon.distanceKm, 0)} km · ${result.data.moon.phaseLabel} (${result.data.moon.illuminationPct.toFixed(0)}%)`,
      catalogLine: '0 catalog fetches (strict L1 lazy LOD)',
    };
  }
  if (result.data.kind === 'solar-system') {
    return {
      title: 'L2 Solar System · SSB-ECLIPTIC-J2000',
      subtitle: 'AU (r^0.56 planets + log outer TNOs) · analytical-kepler',
      detail: `8 planets${catalog?.data.kind === 'l2' ? ' + ' + catalog.data.items.length + ' minor bodies' : ''} · Earth: ${result.data.earthSeasonLabel}`,
      catalogLine,
    };
  }
  if (result.data.kind === 'milky-way') {
    return {
      title: 'L3 Milky Way · GALACTOCENTRIC-KPC',
      subtitle: 'kpc / Myr · model-derived schematic spiral',
      detail: catalog?.data.kind === 'l3'
        ? `Sun r0=8.178 kpc · ${catalog.data.stars.length} stars · ${catalog.data.messier.length} Messier`
        : 'Sun r0=8.178 kpc · T=225 Myr · v≈230 km/s',
      catalogLine,
    };
  }
  if (result.data.kind === 'cosmos') {
    return {
      title: 'L4 Cosmos · LOCAL-GROUP-MPC',
      subtitle: 'Mpc (log10 radial display) · model-derived',
      detail: catalog?.data.kind === 'l4'
        ? `Age ${result.data.cosmicAgeGyr.toFixed(3)} Gyr · ${catalog.data.items.length} galaxies/clusters/voids`
        : `Age ${result.data.cosmicAgeGyr.toFixed(3)} Gyr · CMB ${result.data.cmbDipole.speedKmS} km/s`,
      catalogLine,
    };
  }
  return { title: '', subtitle: '', detail: '', catalogLine: null };
}

function renderFallbackSvg(
  result: CosmicScaleFrameResult,
  isNight: boolean,
): ReactElement {
  const bg = isNight ? '#0b0e16' : '#f4f1ea';
  const ink = isNight ? '#e5e7eb' : '#161614';
  const rule = isNight ? '#334155' : '#b8b09f';
  const accent = isNight ? '#f97316' : '#b93815';
  const info = buildLegendInfo(result);
  return (
    <svg
      viewBox="0 0 960 560"
      role="img"
      aria-label={info.title}
      style={{ width: '100%', height: '100%', display: 'block', background: bg }}
    >
      <circle cx={480} cy={280} r={200} fill="none" stroke={rule} strokeWidth={1} strokeDasharray="4 4" />
      <circle cx={480} cy={280} r={120} fill="none" stroke={rule} strokeWidth={1} />
      <circle cx={480} cy={280} r={52} fill="none" stroke={rule} strokeWidth={1} />
      <circle cx={480} cy={280} r={8} fill={accent} />
      <text x={480} y={258} textAnchor="middle" fill={ink} fontFamily="ui-monospace, Menlo, monospace" fontSize={14}>
        {info.title}
      </text>
      <text x={480} y={518} textAnchor="middle" fill={ink} fontFamily="ui-monospace, Menlo, monospace" fontSize={12}>
        {info.detail}
      </text>
    </svg>
  );
}

function projectForCollision(pos: Readonly<Vec3>, w: number, h: number): { x: number; y: number } {
  const rad = (-22 * Math.PI) / 180;
  const rx = pos[0] * Math.cos(rad) - pos[1] * Math.sin(rad);
  const ry = (pos[0] * Math.sin(rad) + pos[1] * Math.cos(rad)) * 0.55 - pos[2] * 0.8;
  return { x: w / 2 + rx * 2.2, y: h / 2 - ry * 2.2 };
}

export function CosmicScaleScene(props: CosmicScaleSceneProps): ReactElement {
  const { frameResult, theme, webGlOk, DeckGLComponent, layersModule, coreModule, catalog, catalogStatus } = props;
  const isNight = theme === 'night';
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: 1440, h: 858 });

  useEffect(() => {
    const el = hostRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        setSize({ w: Math.round(rect.width), h: Math.round(rect.height) });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Scale-gated L2 minor-body Keplerian evaluation (runs STRICTLY when activeScale === 'solar-system').
  const minorBodies = useMemo<readonly EvaluatedMinorBody[]>(() => {
    if (frameResult.data.kind !== 'solar-system' || catalog?.data.kind !== 'l2') return [];
    return evaluateMinorBodiesAtEpoch(catalog.data.items, frameResult.epochMs);
  }, [frameResult.data.kind, frameResult.epochMs, catalog]);

  const selectableById = useMemo(() => {
    const base = listCosmicSelectableObjects(frameResult);
    const map = new Map<string, SelectedCosmicObject>(base.map((o) => [o.id, o] as const));
    if (catalog && catalog.data.kind === 'l2' && frameResult.data.kind === 'solar-system') {
      for (const mb of minorBodies) {
        map.set('minor:' + mb.id, {
          id: 'minor:' + mb.id,
          name: mb.name,
          objectType: mb.bodyClass,
          rid: `ri.ontology.yataverse.cosmic.l2.${mb.id}`,
          frameId: frameResult.frame.frameId,
          scale: 'solar-system',
          epistemicStatus: 'analytical-kepler',
          coordinatesLabel: fmtVec(mb.positionAu, 'AU', 3),
          metrics: [
            ['Designation', mb.designation],
            ['Class', mb.bodyClass],
            ['Helio. Dist.', `${mb.distanceAu.toFixed(3)} AU`],
            ['Semi-major a', `${mb.aAu.toFixed(4)} AU`],
            ['Eccentricity e', mb.e.toFixed(4)],
            ['Inclination i', `${mb.incDeg.toFixed(3)}°`],
            ['Orbital Period', `${fmtNum(mb.orbitalPeriodYears, 2)} yr`],
            ['Mean Radius', `${fmtNum(mb.radiusKm, 1)} km`],
          ],
          note: 'Loaded lazily from Yataverse immutable /ipfs block and propagated via 12-iter Kepler solver at t_phys.',
          provenance: mb.provenance,
          childScale: null,
          parentScale: 'milky-way',
          ipfsCid: catalog.cid,
          ipfsUrl: catalog.url,
          compressedSha256: catalog.compressedSha256,
          rawSha256: catalog.rawSha256,
          catalogVerified: true,
        });
      }
    }
    if (catalog && catalog.data.kind === 'l3' && frameResult.data.kind === 'milky-way') {
      for (const s of catalog.data.stars) {
        map.set('star:' + s.id, {
          id: 'star:' + s.id,
          name: s.name,
          objectType: 'Star',
          rid: `ri.ontology.yataverse.cosmic.l3.star.${s.id}`,
          frameId: frameResult.frame.frameId,
          scale: 'milky-way',
          epistemicStatus: 'observed-catalog',
          coordinatesLabel: `(${(s.xLy / 1000).toFixed(2)}, ${(s.yLy / 1000).toFixed(2)}, ${(s.zLy / 1000).toFixed(2)}) kly`,
          metrics: [
            ['Spectral Class', s.spectralClass],
            ['Apparent Mag (V)', s.vMag.toFixed(2)],
            ['Distance (Sun)', `${fmtNum(s.distanceLy, 1)} ly`],
            ['RA / Dec (J2000)', `${s.raDeg.toFixed(2)}°, ${s.decDeg.toFixed(2)}°`],
            ['Galactic (l, b)', `${s.galacticLonDeg.toFixed(2)}°, ${s.galacticLatDeg.toFixed(2)}°`],
          ],
          note: 'Public-domain star entry served from self-hosted Yataverse /ipfs catalog (Sun at (-26,670, 0, 0) ly).',
          provenance: s.provenance,
          childScale: null,
          parentScale: 'cosmos',
          ipfsCid: catalog.cid,
          ipfsUrl: catalog.url,
          compressedSha256: catalog.compressedSha256,
          rawSha256: catalog.rawSha256,
          catalogVerified: true,
        });
      }
      for (const m of catalog.data.messier) {
        map.set('messier:' + m.id, {
          id: 'messier:' + m.id,
          name: `${m.messierId} · ${m.name}`,
          objectType: m.objectType,
          rid: `ri.ontology.yataverse.cosmic.l3.messier.${m.id}`,
          frameId: frameResult.frame.frameId,
          scale: 'milky-way',
          epistemicStatus: 'observed-catalog',
          coordinatesLabel: `(${(m.xLy / 1000).toFixed(2)}, ${(m.yLy / 1000).toFixed(2)}, ${(m.zLy / 1000).toFixed(2)}) kly`,
          metrics: [
            ['Messier ID', m.messierId],
            ['Constellation', m.constellation],
            ['Distance (Sun)', `${fmtNum(m.distanceLy, 0)} ly`],
            ['RA / Dec (J2000)', `${m.raDeg.toFixed(2)}°, ${m.decDeg.toFixed(2)}°`],
            ['Galactic (l, b)', `${m.galacticLonDeg.toFixed(2)}°, ${m.galacticLatDeg.toFixed(2)}°`],
          ],
          note: 'Galactic Messier deep-sky object loaded lazily on L3 Milky Way only.',
          provenance: m.provenance,
          childScale: null,
          parentScale: 'cosmos',
          ipfsCid: catalog.cid,
          ipfsUrl: catalog.url,
          compressedSha256: catalog.compressedSha256,
          rawSha256: catalog.rawSha256,
          catalogVerified: true,
        });
      }
    }
    if (catalog && catalog.data.kind === 'l4' && frameResult.data.kind === 'cosmos') {
      const hScale = frameResult.data.hubbleScaleFactor;
      for (const g of catalog.data.items) {
        const projDist = g.distanceMpc > 5 ? g.distanceMpc * hScale : g.distanceMpc;
        map.set('gal:' + g.id, {
          id: 'gal:' + g.id,
          name: g.name,
          objectType: g.objectType,
          rid: `ri.ontology.yataverse.cosmic.l4.${g.id}`,
          frameId: frameResult.frame.frameId,
          scale: 'cosmos',
          epistemicStatus: g.objectType === 'Void' || g.objectType === 'Supercluster' ? 'model-derived' : 'observed-catalog',
          coordinatesLabel: `SG(${g.sgxMpc.toFixed(1)}, ${g.sgyMpc.toFixed(1)}, ${g.sgzMpc.toFixed(1)}) Mpc`,
          metrics: [
            ['Catalog Ref', g.catalogRef],
            ['Distance', `${g.distanceMpc.toFixed(2)} Mpc (proj. ${projDist.toFixed(2)})`],
            ['Redshift z', g.redshiftZ.toFixed(4)],
            ['Galactic (l, b)', `${g.galacticLonDeg.toFixed(1)}°, ${g.galacticLatDeg.toFixed(1)}°`],
          ],
          note: g.note,
          provenance: g.provenance,
          childScale: g.id === 'milky-way' ? 'milky-way' : null,
          parentScale: null,
          ipfsCid: catalog.cid,
          ipfsUrl: catalog.url,
          compressedSha256: catalog.compressedSha256,
          rawSha256: catalog.rawSha256,
          catalogVerified: true,
        });
      }
    }
    return map;
  }, [frameResult, catalog, minorBodies]);

  const initialRotation = useMemo(() => {
    switch (frameResult.scale) {
      case 'earth-moon':
        return { rotationX: 60, rotationOrbit: -24, fitRadius: 132, fill: 0.72 };
      case 'solar-system':
        return { rotationX: 54, rotationOrbit: -18, fitRadius: 168, fill: 0.74 };
      case 'milky-way':
        return { rotationX: 58, rotationOrbit: -14, fitRadius: 132, fill: 0.74 };
      case 'cosmos':
        return { rotationX: 56, rotationOrbit: -22, fitRadius: 140, fill: 0.74 };
      default:
        return { rotationX: 56, rotationOrbit: -20, fitRadius: 132, fill: 0.72 };
    }
  }, [frameResult.scale]);

  const fitZoom = computeOrbitFitZoom(size.w, size.h, initialRotation.fitRadius, initialRotation.fill);
  const initialOrbitZoom = Math.max(-4, Math.min(6, fitZoom + (props.entryZoomOffset ?? 0)));
  const clearColor: [number, number, number, number] = isNight
    ? [0.043, 0.055, 0.086, 1]
    : [0.957, 0.945, 0.918, 1];

  const deckLayers = useMemo(() => {
    if (!DeckGLComponent || !layersModule) return [];
    const L = layersModule;
    const PathLayer = L.PathLayer;
    const LineLayer = L.LineLayer;
    const ScatterplotLayer = L.ScatterplotLayer;
    const TextLayer = L.TextLayer;
    const built: unknown[] = [];

    const gridColor: [number, number, number, number] = isNight ? [68, 82, 108, 105] : [168, 160, 144, 130];
    const axisColor: [number, number, number, number] = isNight ? [90, 104, 132, 120] : [140, 133, 120, 145];
    const textColor: [number, number, number, number] = isNight ? [236, 240, 246, 245] : [22, 22, 20, 245];
    const textOutline: [number, number, number, number] = isNight ? [11, 14, 22, 240] : [244, 241, 234, 245];
    const accentRgb: [number, number, number] = isNight ? [249, 115, 22] : [185, 56, 21];

    const addLabels = (
      items: Array<{
        id: string;
        text: string;
        pos: Vec3;
        kind: string;
        degree: number;
        color?: [number, number, number, number];
        offset?: [number, number];
        sizePx?: number;
        textAnchor?: 'start' | 'middle' | 'end';
      }>,
      skipCollision = false,
    ) => {
      if (!TextLayer || items.length === 0) return;
      let kept = items;
      if (!skipCollision) {
        const boxes = items.map((it) => {
          const pt = projectForCollision(it.pos, size.w, size.h);
          const w = Math.max(48, it.text.length * 6.8 + 10);
          return {
            id: it.id,
            kind: it.kind,
            degree: it.degree,
            box: { x: pt.x - w / 2, y: pt.y - 20, w, h: 18 },
          };
        });
        const keptIds = layoutLabelBoxes(boxes);
        kept = items.filter((it) => it.id === props.selectedId || keptIds.has(it.id));
      }
      // AWAI-4751 L3 depth-clip fix: lift labels slightly above z=0 AND disable depth test
      // via luma.gl 9 native parameters so orbit rings and spiral ribbons never clip text glyphs.
      built.push(new TextLayer({
        id: `cosmic-labels-${frameResult.scale}`,
        data: kept,
        characterSet: 'auto',
        getPosition: (d: { pos: Vec3 }) => [d.pos[0], d.pos[1], d.pos[2] + 1.5],
        getText: (d: { text: string }) => d.text,
        getSize: (d: { sizePx?: number }) => d.sizePx ?? 11.5,
        sizeUnits: 'pixels',
        getTextAnchor: (d: { textAnchor?: 'start' | 'middle' | 'end' }) => d.textAnchor ?? 'middle',
        getColor: (d: { id: string; color?: [number, number, number, number] }) =>
          d.id === props.selectedId ? [accentRgb[0], accentRgb[1], accentRgb[2], 255] : (d.color ?? textColor),
        getPixelOffset: (d: { offset?: [number, number] }) => d.offset ?? [0, -16],
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontWeight: 600,
        outlineWidth: 3.5,
        outlineColor: textOutline,
        parameters: { depthCompare: 'always', depthWriteEnabled: false },
        pickable: false,
        updateTriggers: { getColor: [isNight, props.selectedId] },
      }));
    };

    const pickById = (id: string | undefined) => {
      if (!id) return;
      const obj = selectableById.get(id);
      if (obj) props.onSelectObject(obj);
    };

    // ---- L1: Earth–Moon System ----
    if (frameResult.data.kind === 'earth-moon') {
      const d: EarthMoonFrameData = frameResult.data;
      const shellVisual = [
        { shell: d.orbitalShells[0]!, r: 16, color: isNight ? [56, 189, 248, 160] : [2, 132, 199, 150] },
        { shell: d.orbitalShells[1]!, r: 26, color: isNight ? [129, 140, 248, 140] : [79, 70, 229, 135] },
        { shell: d.orbitalShells[2]!, r: 36, color: isNight ? [251, 191, 36, 165] : [180, 83, 9, 155] },
      ];
      if (PathLayer) {
        built.push(new PathLayer({
          id: 'l1-reference-rings',
          data: [
            { path: buildCircleRing(60, 0, 72) },
            { path: buildCircleRing(ECI_MOON_VISUAL_RADIUS, 0, 72) },
            { path: [[-126, 0, 0], [126, 0, 0]] as Vec3[] },
            { path: [[0, -126, 0], [0, 126, 0]] as Vec3[] },
          ],
          getPath: (it: { path: Vec3[] }) => it.path,
          getColor: gridColor,
          getWidth: 1,
          widthUnits: 'pixels',
          parameters: { depthWriteEnabled: false },
          pickable: false,
        }));
        built.push(new PathLayer({
          id: 'l1-orbital-shells',
          data: shellVisual.map((s) => ({ id: s.shell.id, path: buildCircleRing(s.r, 0, 64), color: s.color })),
          getPath: (it: { path: Vec3[] }) => it.path,
          getColor: (it: { color: [number, number, number, number] }) => it.color,
          getWidth: 1.4,
          widthUnits: 'pixels',
          parameters: { depthWriteEnabled: false },
          pickable: true,
          onClick: (info: { object?: { id: string } }) => pickById(info.object?.id),
        }));
        built.push(new PathLayer({
          id: 'l1-lunar-orbit',
          data: [{
            path: d.lunarOrbitPathKm.map((p) => [p[0] * ECI_DIST_SCALE, p[1] * ECI_DIST_SCALE, p[2] * ECI_DIST_SCALE] as Vec3),
          }],
          getPath: (it: { path: Vec3[] }) => it.path,
          getColor: isNight ? [203, 213, 225, 220] : [71, 85, 105, 210],
          getWidth: 1.9,
          widthUnits: 'pixels',
          parameters: { depthWriteEnabled: false },
          pickable: false,
        }));
      }
      const sunVec: Vec3 = [
        d.sunDirectionEci[0] * 124,
        d.sunDirectionEci[1] * 124,
        d.sunDirectionEci[2] * 124,
      ];
      const tiltRad = (d.earth.axialTiltDeg * Math.PI) / 180;
      const axisEnd: Vec3 = [Math.sin(tiltRad) * 24, 0, Math.cos(tiltRad) * 24];
      const moonPos: Vec3 = [
        d.moon.positionKm[0] * ECI_DIST_SCALE,
        d.moon.positionKm[1] * ECI_DIST_SCALE,
        d.moon.positionKm[2] * ECI_DIST_SCALE,
      ];
      if (LineLayer) {
        built.push(new LineLayer({
          id: 'l1-axial-and-sun-ray',
          data: [
            { from: [-axisEnd[0], -axisEnd[1], -axisEnd[2]] as Vec3, to: axisEnd, color: isNight ? [248, 113, 113, 230] : [185, 56, 21, 220], width: 2 },
            { from: [0, 0, 0] as Vec3, to: sunVec, color: isNight ? [251, 191, 36, 175] : [217, 119, 6, 175], width: 1.6 },
            { from: [0, 0, 0] as Vec3, to: moonPos, color: isNight ? [148, 163, 184, 130] : [100, 116, 139, 120], width: 1.1 },
          ],
          getSourcePosition: (it: { from: Vec3 }) => it.from,
          getTargetPosition: (it: { to: Vec3 }) => it.to,
          getColor: (it: { color: [number, number, number, number] }) => it.color,
          getWidth: (it: { width: number }) => it.width,
          widthUnits: 'pixels',
          pickable: false,
        }));
      }
      if (ScatterplotLayer) {
        built.push(new ScatterplotLayer({
          id: 'l1-bodies-halo',
          data: [
            { id: 'earth', pos: [0, 0, 0] as Vec3, r: 21, color: isNight ? [59, 130, 246, 52] : [29, 78, 216, 36] },
            { id: 'moon', pos: moonPos, r: 15, color: isNight ? [226, 232, 240, 56] : [71, 85, 105, 36] },
          ],
          getPosition: (it: { pos: Vec3 }) => it.pos,
          getRadius: (it: { r: number }) => it.r,
          radiusUnits: 'pixels',
          getFillColor: (it: { color: [number, number, number, number] }) => it.color,
          billboard: true,
          pickable: false,
        }));
        built.push(new ScatterplotLayer({
          id: 'l1-bodies',
          data: [
            { id: 'earth', pos: [0, 0, 0] as Vec3, r: 11, color: isNight ? [96, 165, 250, 255] : [29, 78, 216, 255] },
            { id: 'moon', pos: moonPos, r: 6.5, color: isNight ? [226, 232, 240, 255] : [100, 116, 139, 255] },
            { id: 'sun-dir', pos: sunVec, r: 5.5, color: isNight ? [251, 191, 36, 240] : [217, 119, 6, 245] },
          ],
          getPosition: (it: { pos: Vec3 }) => it.pos,
          getRadius: (it: { r: number }) => it.r,
          radiusUnits: 'pixels',
          getFillColor: (it: { color: [number, number, number, number] }) => it.color,
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: (it: { id: string }) => (it.id === props.selectedId ? 2.6 : 1.4),
          getLineColor: (it: { id: string }) => (it.id === props.selectedId ? [accentRgb[0], accentRgb[1], accentRgb[2], 255] : textOutline),
          billboard: true,
          pickable: true,
          onClick: (info: { object?: { id: string } }) => pickById(info.object?.id),
        }));
      }
      addLabels([
        { id: 'earth', text: 'Earth (23.4°)', pos: [0, 0, 0], kind: 'connector', degree: 10, offset: [0, -30] },
        { id: 'moon', text: `Moon · ${d.moon.phaseLabel}`, pos: moonPos, kind: 'connector', degree: 9, offset: [0, -18] },
        { id: 'geo', text: 'GEO 35,786 km', pos: [36, 0, 0], kind: 'object-type', degree: 5, offset: [14, 10], sizePx: 9.8, textAnchor: 'start' },
        { id: 'sun-dir', text: '☉ Sun direction', pos: sunVec, kind: 'object-type', degree: 6, color: isNight ? [253, 224, 71, 245] : [180, 83, 9, 245], offset: [0, 18], sizePx: 10.5 },
      ], true);
    }

    // ---- L2: Solar System (+ /ipfs Minor Bodies) ----
    if (frameResult.data.kind === 'solar-system') {
      const d: SolarSystemFrameData = frameResult.data;
      if (PathLayer) {
        built.push(new PathLayer({
          id: 'l2-ecliptic-axes',
          data: [
            { path: [[-166, 0, 0], [166, 0, 0]] as Vec3[] },
            { path: [[0, -166, 0], [0, 166, 0]] as Vec3[] },
          ],
          getPath: (it: { path: Vec3[] }) => it.path,
          getColor: axisColor,
          getWidth: 1,
          widthUnits: 'pixels',
          parameters: { depthWriteEnabled: false },
          pickable: false,
        }));
        built.push(new PathLayer({
          id: 'l2-planet-orbits',
          data: d.planets.map((p) => ({
            id: p.id,
            path: p.orbitRingAu.map(compressAuPoint),
            isEarth: p.id === 'earth',
            isSelected: p.id === props.selectedId,
            color: p.colorRgb,
          })),
          getPath: (it: { path: Vec3[] }) => it.path,
          getColor: (it: { isEarth: boolean; isSelected: boolean; color: [number, number, number] }) => {
            if (it.isSelected) return [accentRgb[0], accentRgb[1], accentRgb[2], 245];
            if (it.isEarth) return isNight ? [96, 165, 250, 215] : [29, 78, 216, 210];
            return isNight ? [it.color[0], it.color[1], it.color[2], 120] : [132, 124, 110, 165];
          },
          getWidth: (it: { isEarth: boolean; isSelected: boolean }) => (it.isSelected ? 2.4 : it.isEarth ? 1.8 : 1.1),
          widthUnits: 'pixels',
          parameters: { depthWriteEnabled: false },
          pickable: true,
          onClick: (info: { object?: { id: string } }) => pickById(info.object?.id),
        }));

        // Subtle orbit rings for dwarf planets (Pluto, Eris) and any selected minor body.
        const minorOrbits = minorBodies.filter(
          (mb) => mb.id === 'pluto' || mb.id === 'eris' || mb.id === 'halley' || 'minor:' + mb.id === props.selectedId,
        );
        if (minorOrbits.length > 0) {
          built.push(new PathLayer({
            id: 'l2-minor-body-orbits',
            data: minorOrbits.map((mb) => ({
              id: 'minor:' + mb.id,
              path: mb.orbitRingAu.map(compressAuPoint),
              isSelected: 'minor:' + mb.id === props.selectedId,
              isComet: mb.bodyClass === 'comet',
            })),
            getPath: (it: { path: Vec3[] }) => it.path,
            getColor: (it: { isSelected: boolean; isComet: boolean }) =>
              it.isSelected
                ? [accentRgb[0], accentRgb[1], accentRgb[2], 235]
                : it.isComet
                  ? (isNight ? [45, 212, 191, 95] : [15, 118, 110, 100])
                  : (isNight ? [167, 139, 250, 90] : [109, 40, 217, 92]),
            getWidth: (it: { isSelected: boolean }) => (it.isSelected ? 2.0 : 0.9),
            widthUnits: 'pixels',
            parameters: { depthWriteEnabled: false },
            pickable: false,
          }));
        }

        // Subtle Saturn ring accent
        const saturn = d.planets.find((p) => p.id === 'saturn');
        if (saturn) {
          const sp = compressAuPoint(saturn.positionAu);
          const sRing: Vec3[] = [];
          for (let k = 0; k <= 36; k += 1) {
            const a = (k / 36) * Math.PI * 2;
            sRing.push([sp[0] + Math.cos(a) * 7.8, sp[1] + Math.sin(a) * 5.2, sp[2] + Math.sin(a) * 2.4]);
          }
          built.push(new PathLayer({
            id: 'l2-saturn-ring',
            data: [{ path: sRing }],
            getPath: (it: { path: Vec3[] }) => it.path,
            getColor: isNight ? [234, 198, 126, 200] : [161, 130, 64, 210],
            getWidth: 1.8,
            widthUnits: 'pixels',
            parameters: { depthWriteEnabled: false },
            pickable: false,
          }));
        }
      }
      if (ScatterplotLayer) {
        built.push(new ScatterplotLayer({
          id: 'l2-sun-halo',
          data: [{ id: 'sun', pos: [0, 0, 0] as Vec3 }],
          getPosition: (it: { pos: Vec3 }) => it.pos,
          getRadius: 22,
          radiusUnits: 'pixels',
          getFillColor: isNight ? [251, 191, 36, 56] : [217, 119, 6, 40],
          billboard: true,
          pickable: false,
        }));
        const bodies = [
          { id: 'sun', pos: [0, 0, 0] as Vec3, r: 9.5, color: isNight ? [253, 224, 71, 255] : [217, 119, 6, 255] },
          ...d.planets.map((p) => {
            const r = p.id === 'jupiter' ? 7.8 : p.id === 'saturn' ? 6.8 : p.id === 'uranus' || p.id === 'neptune' ? 5.6 : p.id === 'earth' ? 5.4 : 4.2;
            return {
              id: p.id,
              pos: compressAuPoint(p.positionAu),
              r,
              color: [p.colorRgb[0], p.colorRgb[1], p.colorRgb[2], 255] as [number, number, number, number],
            };
          }),
        ];
        built.push(new ScatterplotLayer({
          id: 'l2-bodies',
          data: bodies,
          getPosition: (it: { pos: Vec3 }) => it.pos,
          getRadius: (it: { id: string; r: number }) => (it.id === props.selectedId ? it.r + 2.5 : it.r),
          radiusUnits: 'pixels',
          getFillColor: (it: { color: [number, number, number, number] }) => it.color,
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: (it: { id: string }) => (it.id === props.selectedId ? 2.6 : 1.3),
          getLineColor: (it: { id: string }) => (it.id === props.selectedId ? [accentRgb[0], accentRgb[1], accentRgb[2], 255] : textOutline),
          billboard: true,
          pickable: true,
          onClick: (info: { object?: { id: string } }) => pickById(info.object?.id),
        }));

        if (minorBodies.length > 0) {
          built.push(new ScatterplotLayer({
            id: 'l2-minor-bodies',
            data: minorBodies.map((mb) => ({
              id: 'minor:' + mb.id,
              bodyClass: mb.bodyClass,
              pos: compressAuPoint(mb.positionAu),
              r: mb.bodyClass === 'dwarf-planet' ? 4.4 : mb.bodyClass === 'comet' ? 3.8 : 3.2,
              color: minorBodyColor(mb.bodyClass, isNight),
            })),
            getPosition: (it: { pos: Vec3 }) => it.pos,
            getRadius: (it: { id: string; r: number }) => (it.id === props.selectedId ? it.r + 2.6 : it.r),
            radiusUnits: 'pixels',
            getFillColor: (it: { color: [number, number, number, number] }) => it.color,
            stroked: true,
            lineWidthUnits: 'pixels',
            getLineWidth: (it: { id: string }) => (it.id === props.selectedId ? 2.4 : 1.0),
            getLineColor: (it: { id: string }) => (it.id === props.selectedId ? [accentRgb[0], accentRgb[1], accentRgb[2], 255] : textOutline),
            billboard: true,
            pickable: true,
            onClick: (info: { object?: { id: string } }) => pickById(info.object?.id),
          }));
        }
      }
      const l2Offsets: Record<string, [number, number]> = {
        mercury: [-22, 16],
        venus: [-28, -10],
        earth: [0, -16],
        mars: [-14, -14],
        jupiter: [0, -16],
        saturn: [0, -18],
        uranus: [0, -15],
        neptune: [0, -15],
      };
      const l2Labels: Array<{
        id: string;
        text: string;
        pos: Vec3;
        kind: string;
        degree: number;
        color?: [number, number, number, number];
        offset?: [number, number];
        sizePx?: number;
        textAnchor?: 'start' | 'middle' | 'end';
      }> = [
        { id: 'sun', text: '☉ Sun', pos: [0, 0, 0], kind: 'connector', degree: 20, offset: [18, 18], sizePx: 10.5, textAnchor: 'start' },
        ...d.planets.map((p) => ({
          id: p.id,
          text: p.name,
          pos: compressAuPoint(p.positionAu),
          kind: p.id === 'earth' || p.id === 'jupiter' || p.id === 'saturn' || p.id === 'neptune' ? 'connector' : 'object-type',
          degree: p.id === 'earth' ? 15 : p.id === 'saturn' ? 14 : 8,
          offset: l2Offsets[p.id] ?? ([0, -14] as [number, number]),
          sizePx: p.id === 'earth' || p.id === 'saturn' ? 11 : 9.6,
          textAnchor: (p.id === 'mars' ? 'end' : 'middle') as 'start' | 'middle' | 'end',
        })),
        ...minorBodies
          .filter((mb) => FEATURED_L2_LABELS.has(mb.id) || 'minor:' + mb.id === props.selectedId)
          .map((mb) => ({
            id: 'minor:' + mb.id,
            text: mb.name,
            pos: compressAuPoint(mb.positionAu),
            kind: 'detail',
            degree: mb.bodyClass === 'dwarf-planet' ? 7 : 5,
            color: minorBodyColor(mb.bodyClass, isNight),
            offset: (mb.id === 'ceres' || mb.id === 'vesta' ? [12, 12] : [0, -13]) as [number, number],
            sizePx: 9.0,
            textAnchor: (mb.id === 'ceres' || mb.id === 'vesta' ? 'start' : 'middle') as 'start' | 'middle' | 'end',
          })),
      ];
      addLabels(l2Labels, false);
    }

    // ---- L3: Milky Way Galaxy (+ /ipfs Stars & Messier) ----
    if (frameResult.data.kind === 'milky-way') {
      const d: MilkyWayFrameData = frameResult.data;
      if (PathLayer) {
        built.push(new PathLayer({
          id: 'l3-gal-rings',
          data: [5, 8.178, 12, 16].map((kpc) => ({ path: buildCircleRing(kpc * GAL_SCALE, 0, 72) })),
          getPath: (it: { path: Vec3[] }) => it.path,
          getColor: gridColor,
          getWidth: 1,
          widthUnits: 'pixels',
          parameters: { depthWriteEnabled: false },
          pickable: false,
        }));
        built.push(new PathLayer({
          id: 'l3-spiral-bands',
          data: d.spiralArms.map((arm) => ({
            id: arm.id,
            isSpur: arm.id === 'orion-spur',
            path: arm.pointsKpc.map((p) => [p[0] * GAL_SCALE, p[1] * GAL_SCALE, p[2] * GAL_SCALE] as Vec3),
          })),
          getPath: (it: { path: Vec3[] }) => it.path,
          getColor: (it: { isSpur: boolean }) =>
            it.isSpur
              ? (isNight ? [251, 191, 36, 52] : [185, 56, 21, 32])
              : (isNight ? [96, 165, 250, 38] : [71, 85, 105, 32]),
          getWidth: (it: { isSpur: boolean }) => (it.isSpur ? 10 : 18),
          widthUnits: 'pixels',
          capRounded: true,
          jointRounded: true,
          parameters: { depthWriteEnabled: false },
          pickable: false,
        }));
        built.push(new PathLayer({
          id: 'l3-spiral-spines',
          data: d.spiralArms.map((arm) => ({
            id: arm.id,
            isSpur: arm.id === 'orion-spur',
            path: arm.pointsKpc.map((p) => [p[0] * GAL_SCALE, p[1] * GAL_SCALE, p[2] * GAL_SCALE] as Vec3),
          })),
          getPath: (it: { path: Vec3[] }) => it.path,
          getColor: (it: { isSpur: boolean }) =>
            it.isSpur
              ? (isNight ? [251, 191, 36, 170] : [185, 56, 21, 155])
              : (isNight ? [125, 165, 232, 125] : [71, 85, 105, 130]),
          getWidth: (it: { isSpur: boolean }) => (it.isSpur ? 1.8 : 1.15),
          widthUnits: 'pixels',
          parameters: { depthWriteEnabled: false },
          pickable: false,
        }));
        built.push(new PathLayer({
          id: 'l3-solar-orbit',
          data: [{ path: d.solarOrbitRingKpc.map((p) => [p[0] * GAL_SCALE, p[1] * GAL_SCALE, 0] as Vec3) }],
          getPath: (it: { path: Vec3[] }) => it.path,
          getColor: isNight ? [249, 115, 22, 220] : [185, 56, 21, 215],
          getWidth: 1.5,
          widthUnits: 'pixels',
          parameters: { depthWriteEnabled: false },
          pickable: false,
        }));
      }
      if (ScatterplotLayer) {
        if (catalog?.data.kind === 'l3') {
          built.push(new ScatterplotLayer({
            id: 'l3-catalog-stars',
            data: catalog.data.stars.map((s) => ({
              id: 'star:' + s.id,
              pos: rotateGalacticOffset(s, d.solarPositionKpc, d.deltaMyr),
              r: s.vMag <= 0.5 ? 3.2 : s.vMag <= 1.5 ? 2.5 : 1.9,
              color: spectralStarColor(s.spectralClass, isNight),
            })),
            getPosition: (it: { pos: Vec3 }) => it.pos,
            getRadius: (it: { id: string; r: number }) => (it.id === props.selectedId ? it.r + 2.8 : it.r),
            radiusUnits: 'pixels',
            getFillColor: (it: { color: [number, number, number, number] }) => it.color,
            stroked: true,
            lineWidthUnits: 'pixels',
            getLineWidth: (it: { id: string }) => (it.id === props.selectedId ? 2.2 : 0),
            getLineColor: [accentRgb[0], accentRgb[1], accentRgb[2], 255],
            billboard: true,
            parameters: { depthWriteEnabled: false },
            pickable: true,
            onClick: (info: { object?: { id: string } }) => pickById(info.object?.id),
          }));
          built.push(new ScatterplotLayer({
            id: 'l3-catalog-messier',
            data: catalog.data.messier.map((m) => ({
              id: 'messier:' + m.id,
              pos: rotateGalacticOffset(m, d.solarPositionKpc, d.deltaMyr),
              r: m.objectType === 'globular-cluster' ? 3.5 : m.objectType === 'supernova-remnant' ? 4.0 : 3.0,
              color: m.objectType === 'globular-cluster'
                ? (isNight ? [196, 181, 253, 210] : [109, 40, 217, 190])
                : (isNight ? [52, 211, 153, 210] : [15, 118, 110, 195]),
            })),
            getPosition: (it: { pos: Vec3 }) => it.pos,
            getRadius: (it: { id: string; r: number }) => (it.id === props.selectedId ? it.r + 2.6 : it.r),
            radiusUnits: 'pixels',
            filled: false,
            stroked: true,
            lineWidthUnits: 'pixels',
            getLineWidth: (it: { id: string }) => (it.id === props.selectedId ? 2.4 : 1.35),
            getLineColor: (it: { id: string; color: [number, number, number, number] }) =>
              it.id === props.selectedId ? [accentRgb[0], accentRgb[1], accentRgb[2], 255] : it.color,
            billboard: true,
            parameters: { depthWriteEnabled: false },
            pickable: true,
            onClick: (info: { object?: { id: string } }) => pickById(info.object?.id),
          }));
        }

        const markers = d.landmarks.map((lm) => {
          const pos: Vec3 = [lm.positionKpc[0] * GAL_SCALE, lm.positionKpc[1] * GAL_SCALE, lm.positionKpc[2] * GAL_SCALE];
          const color: [number, number, number, number] =
            lm.id === 'sgr-a'
              ? (isNight ? [253, 224, 71, 255] : [22, 22, 20, 255])
              : lm.id === 'solar-system'
                ? (isNight ? [249, 115, 22, 255] : [185, 56, 21, 255])
                : lm.objectType === 'Nebula'
                  ? (isNight ? [52, 211, 153, 240] : [15, 118, 110, 240])
                  : (isNight ? [147, 197, 253, 235] : [29, 78, 216, 235]);
          const r = lm.id === 'sgr-a' ? 9 : lm.id === 'solar-system' ? 7.2 : lm.objectType === 'Nebula' ? 5.2 : 3.8;
          return { id: lm.id, pos, r, color };
        });
        built.push(new ScatterplotLayer({
          id: 'l3-core-halo',
          data: markers.filter((m) => m.id === 'sgr-a' || m.id === 'solar-system'),
          getPosition: (it: { pos: Vec3 }) => it.pos,
          getRadius: (it: { id: string }) => (it.id === 'sgr-a' ? 24 : 16),
          radiusUnits: 'pixels',
          getFillColor: (it: { id: string }) =>
            it.id === 'sgr-a'
              ? (isNight ? [251, 191, 36, 48] : [217, 119, 6, 36])
              : (isNight ? [249, 115, 22, 58] : [185, 56, 21, 38]),
          billboard: true,
          parameters: { depthWriteEnabled: false },
          pickable: false,
        }));
        built.push(new ScatterplotLayer({
          id: 'l3-landmarks',
          data: markers,
          getPosition: (it: { pos: Vec3 }) => it.pos,
          getRadius: (it: { id: string; r: number }) => (it.id === props.selectedId ? it.r + 2.5 : it.r),
          radiusUnits: 'pixels',
          getFillColor: (it: { color: [number, number, number, number] }) => it.color,
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: (it: { id: string }) => (it.id === props.selectedId ? 2.6 : 1.3),
          getLineColor: (it: { id: string }) => (it.id === props.selectedId ? [accentRgb[0], accentRgb[1], accentRgb[2], 255] : textOutline),
          billboard: true,
          pickable: true,
          onClick: (info: { object?: { id: string } }) => pickById(info.object?.id),
        }));
      }

      const l3Labels: Array<{
        id: string;
        text: string;
        pos: Vec3;
        kind: string;
        degree: number;
        color?: [number, number, number, number];
        offset?: [number, number];
        sizePx?: number;
        textAnchor?: 'start' | 'middle' | 'end';
      }> = [
        { id: 'sgr-a', text: 'Sgr A*', pos: [0, 0, 0], kind: 'connector', degree: 20, offset: [0, -20], sizePx: 11.5 },
        {
          id: 'solar-system',
          text: '☉ Solar System',
          pos: [d.solarPositionKpc[0] * GAL_SCALE, d.solarPositionKpc[1] * GAL_SCALE, d.solarPositionKpc[2] * GAL_SCALE],
          kind: 'connector',
          degree: 18,
          offset: [0, -22],
          sizePx: 11.2,
        },
        ...d.landmarks
          .filter((lm) => lm.id === 'orion-nebula' || lm.id === 'crab-nebula')
          .map((lm) => ({
            id: lm.id,
            text: lm.id === 'orion-nebula' ? 'M42 Orion' : 'M1 Crab',
            pos: [lm.positionKpc[0] * GAL_SCALE, lm.positionKpc[1] * GAL_SCALE, lm.positionKpc[2] * GAL_SCALE] as Vec3,
            kind: 'object-type',
            degree: 14,
            offset: (lm.id === 'orion-nebula' ? [16, 20] : [-16, 18]) as [number, number],
            sizePx: 9.8,
            textAnchor: (lm.id === 'orion-nebula' ? 'start' : 'end') as 'start' | 'end',
          })),
        {
          id: 'arm-perseus',
          text: 'Perseus Arm',
          pos: [-96, -72, 0],
          kind: 'detail',
          degree: 6,
          color: isNight ? [148, 163, 184, 210] : [87, 83, 78, 220],
          offset: [0, 0],
          sizePx: 9.5,
        },
        {
          id: 'arm-scutum',
          text: 'Scutum–Centaurus',
          pos: [94, 72, 0],
          kind: 'detail',
          degree: 6,
          color: isNight ? [148, 163, 184, 210] : [87, 83, 78, 220],
          offset: [0, 0],
          sizePx: 9.5,
        },
      ];
      if (catalog?.data.kind === 'l3') {
        for (const m of catalog.data.messier) {
          if (!FEATURED_L3_MESSIER_LABELS.has(m.id) && 'messier:' + m.id !== props.selectedId) continue;
          l3Labels.push({
            id: 'messier:' + m.id,
            text: `${m.messierId} ${m.name.split(' ')[0]}`,
            pos: rotateGalacticOffset(m, d.solarPositionKpc, d.deltaMyr),
            kind: 'detail',
            degree: 4,
            color: isNight ? [110, 231, 183, 215] : [15, 118, 110, 225],
            offset: [10, -10],
            sizePx: 8.8,
            textAnchor: 'start',
          });
        }
      }
      addLabels(l3Labels, true);
    }

    // ---- L4: Cosmos / Local Group / Laniakea (+ /ipfs Galaxies & Clusters) ----
    if (frameResult.data.kind === 'cosmos') {
      const d: CosmosFrameData = frameResult.data;
      const ringMpc = [
        { r: 1, label: '1 Mpc' },
        { r: 10, label: '10 Mpc' },
        { r: 65, label: '65 Mpc' },
        { r: 200, label: '200 Mpc' },
      ];
      if (PathLayer) {
        built.push(new PathLayer({
          id: 'l4-distance-rings',
          data: ringMpc.map((it) => ({ path: buildCircleRing(Math.log10(1 + it.r * 20) * 34, 0, 72) })),
          getPath: (it: { path: Vec3[] }) => it.path,
          getColor: gridColor,
          getWidth: 1,
          widthUnits: 'pixels',
          parameters: { depthWriteEnabled: false },
          pickable: false,
        }));
      }
      const cmbTip: Vec3 = [
        d.cmbDipole.directionUnit[0] * 76,
        d.cmbDipole.directionUnit[1] * 76,
        d.cmbDipole.directionUnit[2] * 76,
      ];
      if (LineLayer) {
        built.push(new LineLayer({
          id: 'l4-spokes-and-cmb',
          data: [
            ...d.nodes
              .filter((n) => n.id !== 'milky-way')
              .map((n) => ({
                from: [0, 0, 0] as Vec3,
                to: compressMpcPoint(n.projectedPositionMpc),
                color: isNight ? [90, 108, 138, 80] : [140, 133, 120, 95],
                width: 1,
              })),
            {
              from: [0, 0, 0] as Vec3,
              to: cmbTip,
              color: isNight ? [251, 146, 60, 240] : [185, 56, 21, 240],
              width: 2.6,
            },
          ],
          getSourcePosition: (it: { from: Vec3 }) => it.from,
          getTargetPosition: (it: { to: Vec3 }) => it.to,
          getColor: (it: { color: [number, number, number, number] }) => it.color,
          getWidth: (it: { width: number }) => it.width,
          widthUnits: 'pixels',
          pickable: false,
        }));
      }
      if (ScatterplotLayer) {
        if (catalog?.data.kind === 'l4') {
          const coreIds = new Set(d.nodes.map((n) => n.id));
          const extraItems: L4GalaxyItem[] = catalog.data.items.filter(
            (g) => !coreIds.has(g.id) && g.id !== 'm31' && g.id !== 'm33' && g.id !== 'm81' && g.id !== 'm87',
          );
          const solidExtras = extraItems.filter((g) => g.objectType !== 'Void');
          const voidExtras = extraItems.filter((g) => g.objectType === 'Void');
          if (solidExtras.length > 0) {
            built.push(new ScatterplotLayer({
              id: 'l4-catalog-galaxies',
              data: solidExtras.map((g) => {
                const projDist = g.distanceMpc > 5 ? g.distanceMpc * d.hubbleScaleFactor : g.distanceMpc;
                const rawPos = galacticSphericalToVec3(g.galacticLonDeg, g.galacticLatDeg, projDist);
                return {
                  id: 'gal:' + g.id,
                  objectType: g.objectType,
                  pos: compressMpcPoint(rawPos),
                  r: g.objectType === 'Supercluster' ? 6.2 : g.objectType === 'GalaxyCluster' ? 5.2 : g.objectType === 'GalaxyGroup' ? 4.0 : 2.8,
                };
              }),
              getPosition: (it: { pos: Vec3 }) => it.pos,
              getRadius: (it: { id: string; r: number }) => (it.id === props.selectedId ? it.r + 2.5 : it.r),
              radiusUnits: 'pixels',
              filled: true,
              stroked: true,
              lineWidthUnits: 'pixels',
              getLineWidth: (it: { id: string }) => (it.id === props.selectedId ? 2.4 : 0.9),
              getFillColor: (it: { objectType: string }) => {
                if (it.objectType === 'Supercluster') return isNight ? [249, 115, 22, 195] : [185, 56, 21, 180];
                if (it.objectType === 'GalaxyCluster') return isNight ? [167, 139, 250, 200] : [109, 40, 217, 185];
                if (it.objectType === 'GalaxyGroup') return isNight ? [52, 211, 153, 195] : [15, 118, 110, 185];
                return isNight ? [203, 213, 225, 175] : [87, 83, 78, 165];
              },
              getLineColor: (it: { id: string }) =>
                it.id === props.selectedId ? [accentRgb[0], accentRgb[1], accentRgb[2], 255] : textOutline,
              billboard: true,
              parameters: { depthWriteEnabled: false },
              pickable: true,
              onClick: (info: { object?: { id: string } }) => pickById(info.object?.id),
            }));
          }
          if (voidExtras.length > 0) {
            built.push(new ScatterplotLayer({
              id: 'l4-catalog-voids',
              data: voidExtras.map((g) => {
                const projDist = g.distanceMpc > 5 ? g.distanceMpc * d.hubbleScaleFactor : g.distanceMpc;
                const rawPos = galacticSphericalToVec3(g.galacticLonDeg, g.galacticLatDeg, projDist);
                return {
                  id: 'gal:' + g.id,
                  pos: compressMpcPoint(rawPos),
                  r: 12,
                };
              }),
              getPosition: (it: { pos: Vec3 }) => it.pos,
              getRadius: (it: { id: string; r: number }) => (it.id === props.selectedId ? it.r + 3 : it.r),
              radiusUnits: 'pixels',
              filled: false,
              stroked: true,
              lineWidthUnits: 'pixels',
              getLineWidth: (it: { id: string }) => (it.id === props.selectedId ? 2.5 : 1.5),
              getLineColor: (it: { id: string }) =>
                it.id === props.selectedId
                  ? [accentRgb[0], accentRgb[1], accentRgb[2], 255]
                  : (isNight ? [148, 163, 184, 185] : [120, 113, 108, 185]),
              billboard: true,
              parameters: { depthWriteEnabled: false },
              pickable: true,
              onClick: (info: { object?: { id: string } }) => pickById(info.object?.id),
            }));
          }
        }

        built.push(new ScatterplotLayer({
          id: 'l4-nodes-halo',
          data: d.nodes.filter((n) => n.objectType === 'Supercluster' || n.objectType === 'GalaxyCluster' || n.id === 'milky-way'),
          getPosition: (n: { projectedPositionMpc: Vec3 }) => compressMpcPoint(n.projectedPositionMpc),
          getRadius: (n: { objectType: string }) => (n.objectType === 'Supercluster' ? 20 : 16),
          radiusUnits: 'pixels',
          getFillColor: (n: { id: string; objectType: string }) =>
            n.id === 'milky-way'
              ? (isNight ? [96, 165, 250, 56] : [29, 78, 216, 38])
              : n.objectType === 'Supercluster'
                ? (isNight ? [249, 115, 22, 46] : [185, 56, 21, 34])
                : (isNight ? [167, 139, 250, 48] : [109, 40, 217, 36]),
          billboard: true,
          parameters: { depthWriteEnabled: false },
          pickable: false,
        }));
        built.push(new ScatterplotLayer({
          id: 'l4-nodes',
          data: d.nodes,
          getPosition: (n: { projectedPositionMpc: Vec3 }) => compressMpcPoint(n.projectedPositionMpc),
          getRadius: (n: { id: string; objectType: string }) => {
            const base = n.id === 'milky-way' ? 8.2 : n.objectType === 'Supercluster' ? 7.8 : n.objectType === 'GalaxyCluster' ? 6.8 : n.objectType === 'GalaxyGroup' ? 5.2 : 4.6;
            return n.id === props.selectedId ? base + 2.5 : base;
          },
          radiusUnits: 'pixels',
          getFillColor: (n: { id: string; objectType: string }) => {
            if (n.id === 'milky-way') return isNight ? [96, 165, 250, 255] : [29, 78, 216, 255];
            if (n.objectType === 'Supercluster') return isNight ? [249, 115, 22, 245] : [185, 56, 21, 240];
            if (n.objectType === 'GalaxyCluster') return isNight ? [167, 139, 250, 245] : [109, 40, 217, 240];
            if (n.objectType === 'GalaxyGroup') return isNight ? [52, 211, 153, 240] : [15, 118, 110, 240];
            return isNight ? [226, 232, 240, 240] : [71, 85, 105, 240];
          },
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: (n: { id: string }) => (n.id === props.selectedId ? 2.6 : 1.3),
          getLineColor: (n: { id: string }) => (n.id === props.selectedId ? [accentRgb[0], accentRgb[1], accentRgb[2], 255] : textOutline),
          billboard: true,
          pickable: true,
          onClick: (info: { object?: { id: string } }) => pickById(info.object?.id),
        }));
      }
      const l4Labels: Array<{
        id: string;
        text: string;
        pos: Vec3;
        kind: string;
        degree: number;
        color?: [number, number, number, number];
        offset?: [number, number];
        sizePx?: number;
        textAnchor?: 'start' | 'middle' | 'end';
      }> = [];
      for (const n of d.nodes) {
        if (n.id === 'lmc' || n.id === 'smc' || n.id === 'triangulum-m33') continue;
        const pos = compressMpcPoint(n.projectedPositionMpc);
        const distTxt = n.distanceMpc < 1 ? n.distanceMpc.toFixed(2) : n.distanceMpc.toFixed(1);
        if (n.id === 'milky-way') {
          l4Labels.push({ id: n.id, text: 'Milky Way (0 Mpc)', pos, kind: 'connector', degree: 20, offset: [16, -2], sizePx: 11, textAnchor: 'start' });
        } else if (n.id === 'andromeda-m31') {
          l4Labels.push({ id: n.id, text: `Andromeda M31 (${distTxt} Mpc)`, pos, kind: 'connector', degree: 16, offset: [-14, 2], sizePx: 9.8, textAnchor: 'end' });
        } else if (n.id === 'virgo-cluster') {
          l4Labels.push({ id: n.id, text: `Virgo Cluster (${distTxt} Mpc)`, pos, kind: 'connector', degree: 14, offset: [0, -18], sizePx: 10.5 });
        } else if (n.id === 'm81-group') {
          l4Labels.push({ id: n.id, text: `M81 Group (${distTxt} Mpc)`, pos, kind: 'object-type', degree: 8, offset: [0, -14], sizePx: 9.8 });
        } else if (n.id === 'centaurus-a') {
          l4Labels.push({ id: n.id, text: `Centaurus A (${distTxt} Mpc)`, pos, kind: 'object-type', degree: 8, offset: [14, 4], sizePx: 9.8, textAnchor: 'start' });
        } else if (n.id === 'shapley-supercluster') {
          l4Labels.push({ id: n.id, text: `Shapley Supercluster (${distTxt} Mpc)`, pos, kind: 'connector', degree: 15, offset: [16, 4], sizePx: 10.2, textAnchor: 'start' });
        } else if (n.id === 'great-attractor') {
          l4Labels.push({ id: n.id, text: `Great Attractor (${distTxt} Mpc)`, pos, kind: 'connector', degree: 15, offset: [0, 18], sizePx: 10.2 });
        }
      }
      if (catalog?.data.kind === 'l4') {
        for (const g of catalog.data.items) {
          if (!FEATURED_L4_LABELS.has(g.id) && 'gal:' + g.id !== props.selectedId) continue;
          const projDist = g.distanceMpc > 5 ? g.distanceMpc * d.hubbleScaleFactor : g.distanceMpc;
          const rawPos = galacticSphericalToVec3(g.galacticLonDeg, g.galacticLatDeg, projDist);
          l4Labels.push({
            id: 'gal:' + g.id,
            text: `${g.name} (${g.distanceMpc.toFixed(0)} Mpc)`,
            pos: compressMpcPoint(rawPos),
            kind: 'detail',
            degree: 6,
            color: g.objectType === 'Void'
              ? (isNight ? [148, 163, 184, 215] : [100, 116, 139, 225])
              : undefined,
            offset: g.id === 'bootes-void' ? [14, -12] : [0, -14],
            sizePx: 9.0,
            textAnchor: g.id === 'bootes-void' ? 'start' : 'middle',
          });
        }
      }
      l4Labels.push({
        id: 'cmb-dipole',
        text: `CMB Dipole ${d.cmbDipole.speedKmS.toFixed(0)} km/s`,
        pos: cmbTip,
        kind: 'connector',
        degree: 17,
        color: isNight ? [253, 186, 116, 250] : [185, 56, 21, 250],
        offset: [-14, 16],
        sizePx: 10.2,
        textAnchor: 'end',
      });
      addLabels(l4Labels, true);
    }

    return built;
  }, [DeckGLComponent, layersModule, frameResult, isNight, props.selectedId, props.onSelectObject, selectableById, size.w, size.h, catalog, minorBodies]);

  const orbitView = useMemo(() => {
    const OrbitView = coreModule?.OrbitView as (new (opts: Record<string, unknown>) => unknown) | undefined;
    return OrbitView ? [new OrbitView({ id: `cosmic-${frameResult.scale}` })] : undefined;
  }, [coreModule, frameResult.scale]);

  const legend = buildLegendInfo(frameResult, catalog, catalogStatus);

  return (
    <div
      className="yv-cosmic-scene"
      ref={hostRef}
      data-testid="cosmic-scale-scene"
      data-cosmic-scale={frameResult.scale}
      data-catalog-status={catalogStatus ?? 'idle'}
      data-catalog-verified={String(Boolean(catalog?.verified))}
    >
      {webGlOk ? (
        DeckGLComponent && orbitView ? (
          <DeckGLComponent
            key={`${frameResult.scale}-${props.resetNonce}`}
            views={orbitView}
            initialViewState={{
              target: [0, 0, 0],
              zoom: initialOrbitZoom,
              minZoom: -4,
              maxZoom: 6,
              rotationX: initialRotation.rotationX,
              rotationOrbit: initialRotation.rotationOrbit,
            }}
            onViewStateChange={props.onOrbitZoomChange
              ? (params: { viewState?: { zoom?: number } }) => {
                  const z = params.viewState?.zoom;
                  if (typeof z === 'number' && Number.isFinite(z)) {
                    props.onOrbitZoomChange?.(z, fitZoom);
                  }
                }
              : undefined}
            controller={true}
            layers={deckLayers}
            width="100%"
            height="100%"
            parameters={{ clearColor }}
            getCursor={({ isHovering }: { isHovering: boolean }) => (isHovering ? 'pointer' : 'grab')}
            getTooltip={(info: { object?: { id?: string } }) => {
              const id = info.object?.id;
              if (!id) return null;
              const obj = selectableById.get(id);
              return obj ? { text: `${obj.name} · ${obj.epistemicStatus}` } : null;
            }}
            onError={props.onWebGlError}
          />
        ) : (
          <div className="yv-earth-status-pill" data-testid="webgl-initializing">
            Initializing celestial WebGL canvas…
          </div>
        )
      ) : (
        <div className="yv-earth-svg-wrap" data-testid="cosmic-svg-fallback">
          {renderFallbackSvg(frameResult, isNight)}
        </div>
      )}

      <div className="yv-cosmic-legend" data-testid="cosmic-frame-legend">
        <strong>{legend.title}</strong>
        <span>{legend.subtitle}</span>
        <span>{legend.detail}</span>
        {legend.catalogLine ? (
          <span style={{ color: catalog?.verified ? 'var(--yv-ok, #15803d)' : undefined, fontWeight: catalog?.verified ? 700 : 500 }}>
            {legend.catalogLine}
          </span>
        ) : null}
        {props.spaceWeatherLine ? (
          <span
            data-testid="cosmic-space-weather-line"
            style={{ color: isNight ? '#fdba74' : '#b93815', fontWeight: 700, marginTop: '0.1rem' }}
          >
            {props.spaceWeatherLine}
          </span>
        ) : null}
      </div>
    </div>
  );
}
