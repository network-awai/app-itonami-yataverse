// AWAI-4700: Shared "Sumi & Washi Scientific Monograph x Living Research Notebook"
// theme tokens, deterministic jewel domain palette, and geometric delta helper.
// Pure module (zero node:* imports, DOM access guarded for node --test).

export type YataverseTheme = 'paper' | 'night';
export const YATAVERSE_THEME_STORAGE_KEY = 'yataverse-theme' as const;

export type JewelRole =
  | 'cobalt'
  | 'vermilion'
  | 'viridian'
  | 'ochre'
  | 'plum'
  | 'teal'
  | 'amber';

export type JewelSwatch = {
  readonly hex: string;
  readonly rgb: readonly [number, number, number, number];
};

export const JEWEL_PALETTE_PAPER: Readonly<Record<JewelRole, JewelSwatch>> = Object.freeze({
  cobalt: Object.freeze({ hex: '#1d4ed8', rgb: [29, 78, 216, 240] as const }),
  vermilion: Object.freeze({ hex: '#b93815', rgb: [185, 56, 21, 245] as const }),
  viridian: Object.freeze({ hex: '#15803d', rgb: [21, 128, 61, 240] as const }),
  ochre: Object.freeze({ hex: '#b45309', rgb: [180, 83, 9, 240] as const }),
  plum: Object.freeze({ hex: '#6d28d9', rgb: [109, 40, 217, 240] as const }),
  teal: Object.freeze({ hex: '#0f766e', rgb: [15, 118, 110, 240] as const }),
  amber: Object.freeze({ hex: '#d97706', rgb: [217, 119, 6, 245] as const }),
});

export const JEWEL_PALETTE_NIGHT: Readonly<Record<JewelRole, JewelSwatch>> = Object.freeze({
  cobalt: Object.freeze({ hex: '#60a5fa', rgb: [96, 165, 250, 245] as const }),
  vermilion: Object.freeze({ hex: '#f97316', rgb: [249, 115, 22, 245] as const }),
  viridian: Object.freeze({ hex: '#34d399', rgb: [52, 211, 153, 245] as const }),
  ochre: Object.freeze({ hex: '#fbbf24', rgb: [251, 191, 36, 245] as const }),
  plum: Object.freeze({ hex: '#a78bfa', rgb: [167, 139, 250, 245] as const }),
  teal: Object.freeze({ hex: '#2dd4bf', rgb: [45, 212, 191, 245] as const }),
  amber: Object.freeze({ hex: '#fbbf24', rgb: [251, 191, 36, 245] as const }),
});

const FALLBACK_ROLES: readonly JewelRole[] = Object.freeze([
  'cobalt',
  'vermilion',
  'viridian',
  'ochre',
  'plum',
  'teal',
]);

function fnv1a32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function jewelColorForSite(
  site: {
    id?: string;
    label?: string;
    kind?: string;
    layer?: string;
    lifecycle?: string;
    meta?: Record<string, unknown>;
  },
  theme: YataverseTheme = 'paper',
): { role: JewelRole; hex: string; rgb: [number, number, number, number] } {
  const palette = theme === 'night' ? JEWEL_PALETTE_NIGHT : JEWEL_PALETTE_PAPER;
  const pick = (role: JewelRole) => {
    const swatch = palette[role];
    return {
      role,
      hex: swatch.hex,
      rgb: [swatch.rgb[0], swatch.rgb[1], swatch.rgb[2], swatch.rgb[3]] as [number, number, number, number],
    };
  };

  if (site.lifecycle === 'proposed') return pick('amber');
  if (site.lifecycle === 'accepted') return pick('cobalt');

  const meta = site.meta ?? {};
  const haystack = [
    site.id,
    site.label,
    site.layer,
    meta['domainId'],
    meta['domain'],
    meta['wiki_href'],
    meta['sqlColumn'],
  ]
    .filter((v): v is string => typeof v === 'string' && v.length > 0)
    .join(' ')
    .toLowerCase();

  if (/geospatial|aviation|sekai|airport|geofeature|country|reserve/.test(haystack)) return pick('cobalt');
  if (/corporate|government|hojin|app-store-sync|tender|agency|filing/.test(haystack)) return pick('vermilion');
  if (/medical|iryo|substance|drug|icd11/.test(haystack)) return pick('viridian');
  if (/legal|value-chain|tokkyo|statute|court|treaty|benchmark|supply|patent|awai-app|uber|airbnb|spotify|youtube|lock_in|guardrail|leakage/.test(haystack)) {
    return pick('ochre');
  }
  if (/mathematics|wikipedia-hyakka|hyakka|wikidata|position-map|partitioned-index|msc2020|kotoba|palantir|schema|rdf|owl/.test(haystack)) {
    return pick('plum');
  }
  if (/crypto-sanctions|sanction|crypto|ofac|delta|join/.test(haystack)) return pick('teal');

  switch (site.kind) {
    case 'connector':
      return pick('vermilion');
    case 'object-type':
    case 'subject':
      return pick('plum');
    case 'fact':
      return pick('viridian');
    case 'join':
    case 'rdf-subject':
      return pick('teal');
    default: {
      const seed = site.id || site.label || 'site';
      const role = FALLBACK_ROLES[fnv1a32(seed) % FALLBACK_ROLES.length]!;
      return pick(role);
    }
  }
}

export function readStoredTheme(): YataverseTheme {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return 'paper';
    return window.localStorage.getItem(YATAVERSE_THEME_STORAGE_KEY) === 'night' ? 'night' : 'paper';
  } catch {
    return 'paper';
  }
}

export function writeStoredTheme(theme: YataverseTheme): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(YATAVERSE_THEME_STORAGE_KEY, theme);
    }
  } catch {
    // Storage may be unavailable under strict privacy modes.
  }
  try {
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.setAttribute('data-theme', theme);
    }
  } catch {
    // Non-DOM contexts ignore root attribute sync.
  }
}

export type GeometricSnapshotMetrics = {
  siteCount: number;
  factorCount: number;
  totalMeanWidth: number;
  maxFactorMeanWidth: number;
};

export type GeometricDelta = {
  current: GeometricSnapshotMetrics;
  previous: GeometricSnapshotMetrics | null;
  deltaMeanWidth: number | null;
  deltaSites: number | null;
  deltaFactors: number | null;
  formattedDeltaWidth: string;
};

function round4(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value * 10000) / 10000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function computeGeometricDelta(
  current: GeometricSnapshotMetrics,
  previous: GeometricSnapshotMetrics | null,
): GeometricDelta {
  const safeCurrent: GeometricSnapshotMetrics = {
    siteCount: current.siteCount,
    factorCount: current.factorCount,
    totalMeanWidth: round4(current.totalMeanWidth),
    maxFactorMeanWidth: round4(current.maxFactorMeanWidth),
  };
  if (previous === null) {
    return {
      current: safeCurrent,
      previous: null,
      deltaMeanWidth: null,
      deltaSites: null,
      deltaFactors: null,
      formattedDeltaWidth: 'baseline',
    };
  }
  const safePrev: GeometricSnapshotMetrics = {
    siteCount: previous.siteCount,
    factorCount: previous.factorCount,
    totalMeanWidth: round4(previous.totalMeanWidth),
    maxFactorMeanWidth: round4(previous.maxFactorMeanWidth),
  };
  const deltaMeanWidth = round4(safeCurrent.totalMeanWidth - safePrev.totalMeanWidth);
  const deltaSites = safeCurrent.siteCount - safePrev.siteCount;
  const deltaFactors = safeCurrent.factorCount - safePrev.factorCount;
  const formattedDeltaWidth =
    deltaMeanWidth > 0
      ? '+' + deltaMeanWidth.toFixed(2)
      : deltaMeanWidth < 0
        ? deltaMeanWidth.toFixed(2)
        : '0.00';
  return {
    current: safeCurrent,
    previous: safePrev,
    deltaMeanWidth,
    deltaSites,
    deltaFactors,
    formattedDeltaWidth,
  };
}
