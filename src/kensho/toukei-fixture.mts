// Curated official-statistics fixtures for Kensho Track A (codex:AWAI-4722).
//
// Clearly labeled local fixture data (liveTelemetry=false, storageBackend='local-fixture').
// Includes 4 positive trigger groups (cross-agency divergence, methodology shift,
// arithmetic identity break, revision drift), 4 clean negative controls, and
// 1 unmeasured identity control verifying null-is-never-zero handling.
import {
  KENSHO_SCHEMA_VERSION,
  canonicalJsonStringify,
  sha256Prefixed,
  type KenshoGeoRef,
  type KenshoSourceClaim,
} from '../ontology/kensho-schema.mts';

export type ToukeiImprovementDirection = 'higher-is-better' | 'lower-is-better' | 'either';

export interface ToukeiIndicatorRule {
  indicatorCode: string;
  improvementDirection: ToukeiImprovementDirection;
  crossAgencyToleranceAbs: number;
  crossAgencyToleranceRelPct: number;
  minShiftRelPct: number;
  minShiftAbs: number;
  minRevisionPeriods: number;
  minRevisionSameSignRatio: number;
  minMeanAbsRevisionDrift: number;
}

export interface ToukeiIdentitySpec {
  identityId: string;
  kind: 'sum-of-components' | 'difference' | 'stock-flow';
  entityCode: string;
  indicatorCode: string;
  period: string;
  label: string;
  reportedClaimId: string;
  /** sum-of-components: component claim IDs */
  componentClaimIds?: readonly string[];
  /** difference: minuend - subtrahend */
  minuendClaimId?: string;
  subtrahendClaimId?: string;
  /** stock-flow: opening + inflows - outflows */
  openingClaimId?: string;
  inflowClaimIds?: readonly string[];
  outflowClaimIds?: readonly string[];
  toleranceAbs: number;
  toleranceRelPct?: number;
  unit: string;
  benignExplanations: readonly string[];
  falsificationCriteria: readonly string[];
  geoRefs?: readonly KenshoGeoRef[];
}

export interface ToukeiFixtureDataset {
  label: 'curated-official-stats-fixture';
  liveTelemetry: false;
  storageBackend: 'local-fixture';
  claims: readonly KenshoSourceClaim[];
  indicatorRules: readonly ToukeiIndicatorRule[];
  identitySpecs: readonly ToukeiIdentitySpec[];
}

const GEO_JPN: readonly KenshoGeoRef[] = Object.freeze([
  { lat: 35.6762, lon: 139.6503, countryIso3: 'JPN', label: 'Tokyo' },
]);
const GEO_DEU: readonly KenshoGeoRef[] = Object.freeze([
  { lat: 52.52, lon: 13.405, countryIso3: 'DEU', label: 'Berlin' },
]);
const GEO_GBR: readonly KenshoGeoRef[] = Object.freeze([
  { lat: 51.5072, lon: -0.1276, countryIso3: 'GBR', label: 'London' },
]);
const GEO_FRA: readonly KenshoGeoRef[] = Object.freeze([
  { lat: 48.8566, lon: 2.3522, countryIso3: 'FRA', label: 'Paris' },
]);
const GEO_USA: readonly KenshoGeoRef[] = Object.freeze([
  { lat: 38.9072, lon: -77.0369, countryIso3: 'USA', label: 'Washington DC' },
]);

interface ClaimDraft {
  claimId: string;
  agency: string;
  publisher: string;
  url: string;
  indicatorCode: string;
  indicatorLabel: string;
  entityCode: string;
  period: string;
  vintage: string;
  value: number | null;
  unit: string;
  methodologyTag: string;
  baseYear?: number | null;
  seasonalAdjustment?: string | null;
  basketVersion?: string | null;
  accountingBasis?: string | null;
  observedAt: string;
  geoRefs: readonly KenshoGeoRef[];
  falsificationCriteria: readonly string[];
}

function makeFixtureClaim(draft: ClaimDraft): KenshoSourceClaim {
  const digest = sha256Prefixed(canonicalJsonStringify({
    claimId: draft.claimId,
    agency: draft.agency,
    entityCode: draft.entityCode,
    indicatorCode: draft.indicatorCode,
    period: draft.period,
    vintage: draft.vintage,
    value: draft.value,
    methodologyTag: draft.methodologyTag,
  }));
  return {
    schemaVersion: KENSHO_SCHEMA_VERSION,
    proposalOnly: true,
    grantsAuthority: false,
    dataEqualsAuthority: false,
    epistemicStatus: 'observed',
    sourceRefs: [
      {
        url: draft.url,
        sha256: digest,
        publisher: draft.publisher,
        retrievedAt: draft.observedAt,
        licenseId: 'curated-fixture-metadata-only',
        commercialOk: false,
        licenseVerified: false,
      },
    ],
    falsificationCriteria: draft.falsificationCriteria,
    piiExcluded: true,
    r2Used: false,
    storageBackend: 'local-fixture',
    payloadRetentionMode: 'metadata-only',
    fullTextBytesHeld: 0,
    commercialOk: false,
    licenseVerified: false,
    geoRefs: draft.geoRefs,
    claimId: draft.claimId,
    domain: 'official-statistics',
    track: 'track-a-toukei',
    agency: draft.agency,
    indicatorCode: draft.indicatorCode,
    indicatorLabel: draft.indicatorLabel,
    entityCode: draft.entityCode,
    period: draft.period,
    vintage: draft.vintage,
    value: draft.value,
    unit: draft.unit,
    methodologyTag: draft.methodologyTag,
    baseYear: draft.baseYear ?? null,
    seasonalAdjustment: draft.seasonalAdjustment ?? null,
    basketVersion: draft.basketVersion ?? null,
    accountingBasis: draft.accountingBasis ?? null,
    observedAt: draft.observedAt,
  };
}

const CLAIMS: readonly KenshoSourceClaim[] = Object.freeze([
  // ── 1. Cross-Agency Divergence ─────────────────────────────────────────────
  // Positive 1: JPN Gross Debt (% of GDP) 2024 — WB WDI vs JP MOF (gap = 34.8 pp)
  makeFixtureClaim({
    claimId: 'clm-jpn-debt-wb-2024',
    agency: 'world-bank-wdi',
    publisher: 'World Bank Open Data (WDI fixture)',
    url: 'https://data.worldbank.org/indicator/GC.DOD.TOTL.GD.ZS?locations=JP',
    indicatorCode: 'gov_gross_debt_pct_gdp',
    indicatorLabel: 'General Government Gross Debt (% of GDP)',
    entityCode: 'JPN',
    period: '2024',
    vintage: '2026-v1',
    value: 251.2,
    unit: 'pct-gdp',
    methodologyTag: 'WB-WDI-GFSM-2014',
    accountingBasis: 'imf-gfsm-gross-consolidation',
    observedAt: '2026-12-20T00:00:00.000Z',
    geoRefs: GEO_JPN,
    falsificationCriteria: ['Confirm whether WB WDI and MOF figures converge within 5.0 pp after aligning consolidation perimeter and valuation basis.'],
  }),
  makeFixtureClaim({
    claimId: 'clm-jpn-debt-mof-2024',
    agency: 'jp-mof',
    publisher: 'Ministry of Finance Japan (fixture)',
    url: 'https://www.mof.go.jp/english/policy/jgbs/reference/balance/index.html',
    indicatorCode: 'gov_gross_debt_pct_gdp',
    indicatorLabel: 'Central Government Bond Debt (% of GDP)',
    entityCode: 'JPN',
    period: '2024',
    vintage: '2026-v1',
    value: 216.4,
    unit: 'pct-gdp',
    methodologyTag: 'JP-MOF-FISCAL-FY2024',
    accountingBasis: 'central-gov-bonds-face-value',
    observedAt: '2026-12-20T00:00:00.000Z',
    geoRefs: GEO_JPN,
    falsificationCriteria: ['Reconcile JGB face value plus local government and social security debt against consolidated GFSM gross debt.'],
  }),

  // Positive 2: DEU Gross Debt (% of GDP) 2024 — WB WDI vs ECB SDW (gap = 7.3 pp)
  makeFixtureClaim({
    claimId: 'clm-deu-debt-wb-2024',
    agency: 'world-bank-wdi',
    publisher: 'World Bank Open Data (WDI fixture)',
    url: 'https://data.worldbank.org/indicator/GC.DOD.TOTL.GD.ZS?locations=DE',
    indicatorCode: 'gov_gross_debt_pct_gdp',
    indicatorLabel: 'General Government Gross Debt (% of GDP)',
    entityCode: 'DEU',
    period: '2024',
    vintage: '2026-v1',
    value: 69.8,
    unit: 'pct-gdp',
    methodologyTag: 'WB-WDI-GFSM-2014',
    accountingBasis: 'gfsm-market-value',
    observedAt: '2026-12-20T00:00:00.000Z',
    geoRefs: GEO_DEU,
    falsificationCriteria: ['Verify market-value vs nominal Maastricht face-value adjustment explains the 7.3 pp differential.'],
  }),
  makeFixtureClaim({
    claimId: 'clm-deu-debt-ecb-2024',
    agency: 'ecb-sdw',
    publisher: 'European Central Bank Data Portal (fixture)',
    url: 'https://data.ecb.europa.eu/data/datasets/GFS',
    indicatorCode: 'gov_gross_debt_pct_gdp',
    indicatorLabel: 'General Government Gross Debt EDP (% of GDP)',
    entityCode: 'DEU',
    period: '2024',
    vintage: '2026-v1',
    value: 62.5,
    unit: 'pct-gdp',
    methodologyTag: 'ECB-EDP-ESA2010',
    accountingBasis: 'maastricht-edp-face-value',
    observedAt: '2026-12-20T00:00:00.000Z',
    geoRefs: GEO_DEU,
    falsificationCriteria: ['Check ECB/Eurostat EDP notification tables for valuation date and swap adjustments relative to WB WDI.'],
  }),

  // Negative Control 1: USA CPI YoY 2024 — US BLS vs WB WDI (gap = 0.05 pp <= 0.5 pp)
  makeFixtureClaim({
    claimId: 'clm-usa-cpi-bls-2024',
    agency: 'us-bls',
    publisher: 'US Bureau of Labor Statistics (fixture)',
    url: 'https://www.bls.gov/cpi/data.htm',
    indicatorCode: 'cpi_annual_yoy_pct',
    indicatorLabel: 'Consumer Price Index Annual Change (%)',
    entityCode: 'USA',
    period: '2024',
    vintage: '2026-v1',
    value: 2.95,
    unit: 'pct',
    methodologyTag: 'BLS-CPI-U-ANNUAL',
    accountingBasis: 'calendar-year-mean',
    observedAt: '2026-12-20T00:00:00.000Z',
    geoRefs: GEO_USA,
    falsificationCriteria: ['Divergence below 0.5 pp indicates rounding consistency unless sub-index weighting diverges.'],
  }),
  makeFixtureClaim({
    claimId: 'clm-usa-cpi-wb-2024',
    agency: 'world-bank-wdi',
    publisher: 'World Bank Open Data (WDI fixture)',
    url: 'https://data.worldbank.org/indicator/FP.CPI.TOTL.ZG?locations=US',
    indicatorCode: 'cpi_annual_yoy_pct',
    indicatorLabel: 'Inflation, consumer prices (annual %)',
    entityCode: 'USA',
    period: '2024',
    vintage: '2026-v1',
    value: 2.90,
    unit: 'pct',
    methodologyTag: 'WB-WDI-CPI-ANNUAL',
    accountingBasis: 'calendar-year-mean',
    observedAt: '2026-12-20T00:00:00.000Z',
    geoRefs: GEO_USA,
    falsificationCriteria: ['Confirm annual rounding of BLS monthly index matches WB WDI within 0.5 pp.'],
  }),

  // ── 2. Methodology / Definition Shift Masquerading as Improvement ──────────
  // Positive 1 (higher-is-better): JPN Real Wage Index (jp-mhlw) 2023 -> 2024
  makeFixtureClaim({
    claimId: 'clm-jpn-rwage-mhlw-2023',
    agency: 'jp-mhlw',
    publisher: 'Ministry of Health, Labour and Welfare Japan (fixture)',
    url: 'https://www.mhlw.go.jp/english/database/db-l/monthly-labour.html',
    indicatorCode: 'real_wage_index',
    indicatorLabel: 'Real Wage Index (Cash Earnings)',
    entityCode: 'JPN',
    period: '2023',
    vintage: '2026-v1',
    value: 98.4,
    unit: 'index',
    methodologyTag: 'MHLW-2015-BASE',
    baseYear: 2015,
    seasonalAdjustment: 'X-12-ARIMA',
    basketVersion: '2015-sample-5plus',
    observedAt: '2026-12-20T00:00:00.000Z',
    geoRefs: GEO_JPN,
    falsificationCriteria: ['Backcast 2024 wages under the 2015 sample frame and X-12-ARIMA to verify whether the +5.2 index rise persists.'],
  }),
  makeFixtureClaim({
    claimId: 'clm-jpn-rwage-mhlw-2024',
    agency: 'jp-mhlw',
    publisher: 'Ministry of Health, Labour and Welfare Japan (fixture)',
    url: 'https://www.mhlw.go.jp/english/database/db-l/monthly-labour.html',
    indicatorCode: 'real_wage_index',
    indicatorLabel: 'Real Wage Index (Cash Earnings)',
    entityCode: 'JPN',
    period: '2024',
    vintage: '2026-v1',
    value: 103.6,
    unit: 'index',
    methodologyTag: 'MHLW-2020-BASE-REV',
    baseYear: 2020,
    seasonalAdjustment: 'X-13ARIMA-SEATS',
    basketVersion: '2020-reweighted-ex-imputed-rent',
    observedAt: '2026-12-20T00:00:00.000Z',
    geoRefs: GEO_JPN,
    falsificationCriteria: ['Compare overlap-period growth rates computed on identical CPI deflator and establishment sample weights.'],
  }),

  // Positive 2 (lower-is-better): GBR Unemployment Rate (uk-ons) 2023 -> 2024
  makeFixtureClaim({
    claimId: 'clm-gbr-unemp-ons-2023',
    agency: 'uk-ons',
    publisher: 'Office for National Statistics UK (fixture)',
    url: 'https://www.ons.gov.uk/employmentandlabourmarket/peoplenotinwork/unemployment',
    indicatorCode: 'unemployment_rate_pct',
    indicatorLabel: 'Unemployment Rate (Ages 16+, %)',
    entityCode: 'GBR',
    period: '2023',
    vintage: '2026-v1',
    value: 4.6,
    unit: 'pct',
    methodologyTag: 'ONS-LFS-2019-FRAME',
    baseYear: 2019,
    seasonalAdjustment: 'X-13',
    basketVersion: 'lfs-pre-transformed',
    observedAt: '2026-12-20T00:00:00.000Z',
    geoRefs: GEO_GBR,
    falsificationCriteria: ['Check ONS parallel-run LFS vs transformed LFS estimates for overlapping quarters before attributing drop to labor demand.'],
  }),
  makeFixtureClaim({
    claimId: 'clm-gbr-unemp-ons-2024',
    agency: 'uk-ons',
    publisher: 'Office for National Statistics UK (fixture)',
    url: 'https://www.ons.gov.uk/employmentandlabourmarket/peoplenotinwork/unemployment',
    indicatorCode: 'unemployment_rate_pct',
    indicatorLabel: 'Unemployment Rate (Ages 16+, %)',
    entityCode: 'GBR',
    period: '2024',
    vintage: '2026-v1',
    value: 3.7,
    unit: 'pct',
    methodologyTag: 'ONS-TLFS-2024-REWEIGHT',
    baseYear: 2024,
    seasonalAdjustment: 'X-13-COVID-ADJ',
    basketVersion: 'tlfs-admin-linked',
    observedAt: '2026-12-20T00:00:00.000Z',
    geoRefs: GEO_GBR,
    falsificationCriteria: ['Verify whether claimant-count and PAYE admin indicators confirm a -0.9 pp unemployment drop across 2023-2024.'],
  }),

  // Negative Control 2: FRA HICP Index (fr-insee) — consistent methodology
  makeFixtureClaim({
    claimId: 'clm-fra-hicp-insee-2023',
    agency: 'fr-insee',
    publisher: 'INSEE France (fixture)',
    url: 'https://www.insee.fr/en/statistiques/series/103157731',
    indicatorCode: 'hicp_index',
    indicatorLabel: 'Harmonised Index of Consumer Prices (2015=100)',
    entityCode: 'FRA',
    period: '2023',
    vintage: '2026-v1',
    value: 116.2,
    unit: 'index',
    methodologyTag: 'INSEE-HICP-2015',
    baseYear: 2015,
    seasonalAdjustment: 'X-13ARIMA-SEATS',
    basketVersion: '2015-coicop-v1',
    observedAt: '2026-12-20T00:00:00.000Z',
    geoRefs: GEO_FRA,
    falsificationCriteria: ['Confirm no unreported basket or weighting change occurred between 2023 and 2024.'],
  }),
  makeFixtureClaim({
    claimId: 'clm-fra-hicp-insee-2024',
    agency: 'fr-insee',
    publisher: 'INSEE France (fixture)',
    url: 'https://www.insee.fr/en/statistiques/series/103157731',
    indicatorCode: 'hicp_index',
    indicatorLabel: 'Harmonised Index of Consumer Prices (2015=100)',
    entityCode: 'FRA',
    period: '2024',
    vintage: '2026-v1',
    value: 118.5,
    unit: 'index',
    methodologyTag: 'INSEE-HICP-2015',
    baseYear: 2015,
    seasonalAdjustment: 'X-13ARIMA-SEATS',
    basketVersion: '2015-coicop-v1',
    observedAt: '2026-12-20T00:00:00.000Z',
    geoRefs: GEO_FRA,
    falsificationCriteria: ['Confirm annual COICOP chain-link metadata remained unchanged in Eurostat release notes.'],
  }),

  // ── 3. Arithmetic / Identity Breaks ────────────────────────────────────────
  // Positive 1: JPN 2024 COFOG Total vs 5 components (reported 238.5 vs sum 230.8, residual +7.7)
  makeFixtureClaim({
    claimId: 'clm-jpn-cofog-total-2024',
    agency: 'jp-cao',
    publisher: 'Cabinet Office Japan SNA (fixture)',
    url: 'https://www.esri.cao.go.jp/en/sna/menu.html',
    indicatorCode: 'cofog_total_expenditure_jpy_tn',
    indicatorLabel: 'General Government COFOG Total Expenditure (JPY tn)',
    entityCode: 'JPN',
    period: '2024',
    vintage: '2026-v1',
    value: 238.5,
    unit: 'jpy-tn',
    methodologyTag: 'JP-SNA-COFOG-2024',
    accountingBasis: 'accrual-sna-2008',
    observedAt: '2026-12-20T00:00:00.000Z',
    geoRefs: GEO_JPN,
    falsificationCriteria: ['Verify whether omitted COFOG divisions (defense, environment, housing, recreation) equal the +7.7 JPY tn residual.'],
  }),
  ...[
    { id: 'soc', code: 'cofog_social_protection_jpy_tn', label: 'COFOG Social Protection (JPY tn)', value: 109.2 },
    { id: 'health', code: 'cofog_health_jpy_tn', label: 'COFOG Health (JPY tn)', value: 48.1 },
    { id: 'gps', code: 'cofog_general_public_services_jpy_tn', label: 'COFOG General Public Services (JPY tn)', value: 26.4 },
    { id: 'edu', code: 'cofog_education_jpy_tn', label: 'COFOG Education (JPY tn)', value: 21.8 },
    { id: 'econ', code: 'cofog_economic_affairs_jpy_tn', label: 'COFOG Economic Affairs (JPY tn)', value: 25.3 },
  ].map((part) => makeFixtureClaim({
    claimId: `clm-jpn-cofog-${part.id}-2024`,
    agency: 'jp-cao',
    publisher: 'Cabinet Office Japan SNA (fixture)',
    url: 'https://www.esri.cao.go.jp/en/sna/menu.html',
    indicatorCode: part.code,
    indicatorLabel: part.label,
    entityCode: 'JPN',
    period: '2024',
    vintage: '2026-v1',
    value: part.value,
    unit: 'jpy-tn',
    methodologyTag: 'JP-SNA-COFOG-2024',
    accountingBasis: 'accrual-sna-2008',
    observedAt: '2026-12-20T00:00:00.000Z',
    geoRefs: GEO_JPN,
    falsificationCriteria: ['Check complete 10-division COFOG table to determine if residual matches unenumerated divisions.'],
  })),

  // Positive 2: DEU Population Stock-Flow Balance 2023->2024 (84670 vs 84359+693-1028+390=84414, +256k)
  makeFixtureClaim({
    claimId: 'clm-deu-pop-open-2023',
    agency: 'de-destatis',
    publisher: 'Destatis Germany (fixture)',
    url: 'https://www.destatis.de/EN/Themes/Society-Environment/Population/_node.html',
    indicatorCode: 'population_thousands',
    indicatorLabel: 'Resident Population Opening Stock (thousands)',
    entityCode: 'DEU',
    period: '2023',
    vintage: '2026-v1',
    value: 84359,
    unit: 'thousands',
    methodologyTag: 'DESTATIS-POP-CENSUS',
    observedAt: '2026-12-20T00:00:00.000Z',
    geoRefs: GEO_DEU,
    falsificationCriteria: ['Confirm whether opening stock uses pre-census or post-2022-census intercensal revision base.'],
  }),
  makeFixtureClaim({
    claimId: 'clm-deu-pop-births-2024',
    agency: 'de-destatis',
    publisher: 'Destatis Germany (fixture)',
    url: 'https://www.destatis.de/EN/Themes/Society-Environment/Population/Births/_node.html',
    indicatorCode: 'population_births_thousands',
    indicatorLabel: 'Live Births (thousands)',
    entityCode: 'DEU',
    period: '2024',
    vintage: '2026-v1',
    value: 693,
    unit: 'thousands',
    methodologyTag: 'DESTATIS-VITAL-2024',
    observedAt: '2026-12-20T00:00:00.000Z',
    geoRefs: GEO_DEU,
    falsificationCriteria: ['Reconcile provisional vs final vital registration births counts.'],
  }),
  makeFixtureClaim({
    claimId: 'clm-deu-pop-deaths-2024',
    agency: 'de-destatis',
    publisher: 'Destatis Germany (fixture)',
    url: 'https://www.destatis.de/EN/Themes/Society-Environment/Population/Deaths/_node.html',
    indicatorCode: 'population_deaths_thousands',
    indicatorLabel: 'Deaths (thousands)',
    entityCode: 'DEU',
    period: '2024',
    vintage: '2026-v1',
    value: 1028,
    unit: 'thousands',
    methodologyTag: 'DESTATIS-VITAL-2024',
    observedAt: '2026-12-20T00:00:00.000Z',
    geoRefs: GEO_DEU,
    falsificationCriteria: ['Reconcile provisional vs final death registration counts.'],
  }),
  makeFixtureClaim({
    claimId: 'clm-deu-pop-netmig-2024',
    agency: 'de-destatis',
    publisher: 'Destatis Germany (fixture)',
    url: 'https://www.destatis.de/EN/Themes/Society-Environment/Population/Migration/_node.html',
    indicatorCode: 'population_net_migration_thousands',
    indicatorLabel: 'Net Migration (thousands)',
    entityCode: 'DEU',
    period: '2024',
    vintage: '2026-v1',
    value: 390,
    unit: 'thousands',
    methodologyTag: 'DESTATIS-MIG-2024',
    observedAt: '2026-12-20T00:00:00.000Z',
    geoRefs: GEO_DEU,
    falsificationCriteria: ['Check register deregistration lag and census adjustment line items.'],
  }),
  makeFixtureClaim({
    claimId: 'clm-deu-pop-close-2024',
    agency: 'de-destatis',
    publisher: 'Destatis Germany (fixture)',
    url: 'https://www.destatis.de/EN/Themes/Society-Environment/Population/_node.html',
    indicatorCode: 'population_thousands',
    indicatorLabel: 'Resident Population Closing Stock (thousands)',
    entityCode: 'DEU',
    period: '2024',
    vintage: '2026-v1',
    value: 84670,
    unit: 'thousands',
    methodologyTag: 'DESTATIS-POP-CENSUS',
    observedAt: '2026-12-20T00:00:00.000Z',
    geoRefs: GEO_DEU,
    falsificationCriteria: ['Check published statistical discrepancy / census re-benchmarking residual against +256k gap.'],
  }),

  // Negative Control 3: FRA 2024 Fiscal Balance (-159.5 == 1512.0 - 1671.5)
  makeFixtureClaim({
    claimId: 'clm-fra-fiscal-rev-2024',
    agency: 'fr-insee',
    publisher: 'INSEE France (fixture)',
    url: 'https://www.insee.fr/en/statistiques/series/103157731',
    indicatorCode: 'gov_revenue_eur_bn',
    indicatorLabel: 'General Government Revenue (EUR bn)',
    entityCode: 'FRA',
    period: '2024',
    vintage: '2026-v1',
    value: 1512.0,
    unit: 'eur-bn',
    methodologyTag: 'INSEE-ESA2010',
    accountingBasis: 'esa2010-accrual',
    observedAt: '2026-12-20T00:00:00.000Z',
    geoRefs: GEO_FRA,
    falsificationCriteria: ['Check ESA2010 EDP table updates for revised revenue accruals.'],
  }),
  makeFixtureClaim({
    claimId: 'clm-fra-fiscal-exp-2024',
    agency: 'fr-insee',
    publisher: 'INSEE France (fixture)',
    url: 'https://www.insee.fr/en/statistiques/series/103157731',
    indicatorCode: 'gov_expenditure_eur_bn',
    indicatorLabel: 'General Government Expenditure (EUR bn)',
    entityCode: 'FRA',
    period: '2024',
    vintage: '2026-v1',
    value: 1671.5,
    unit: 'eur-bn',
    methodologyTag: 'INSEE-ESA2010',
    accountingBasis: 'esa2010-accrual',
    observedAt: '2026-12-20T00:00:00.000Z',
    geoRefs: GEO_FRA,
    falsificationCriteria: ['Check ESA2010 EDP table updates for revised expenditure accruals.'],
  }),
  makeFixtureClaim({
    claimId: 'clm-fra-fiscal-bal-2024',
    agency: 'fr-insee',
    publisher: 'INSEE France (fixture)',
    url: 'https://www.insee.fr/en/statistiques/series/103157731',
    indicatorCode: 'fiscal_balance_eur_bn',
    indicatorLabel: 'General Government Net Lending/Borrowing (EUR bn)',
    entityCode: 'FRA',
    period: '2024',
    vintage: '2026-v1',
    value: -159.5,
    unit: 'eur-bn',
    methodologyTag: 'INSEE-ESA2010',
    accountingBasis: 'esa2010-accrual',
    observedAt: '2026-12-20T00:00:00.000Z',
    geoRefs: GEO_FRA,
    falsificationCriteria: ['Identity holds exactly unless consolidation netting rules change.'],
  }),

  // Unmeasured Identity Control: GBR 2024 Fiscal Balance with null value (must NOT coerce null -> 0)
  makeFixtureClaim({
    claimId: 'clm-gbr-fiscal-rev-2024',
    agency: 'uk-ons',
    publisher: 'Office for National Statistics UK (fixture)',
    url: 'https://www.ons.gov.uk/economy/governmentpublicsectorandtaxes',
    indicatorCode: 'gov_revenue_gbp_bn',
    indicatorLabel: 'Public Sector Current Receipts (GBP bn)',
    entityCode: 'GBR',
    period: '2024',
    vintage: '2026-v1',
    value: 1145.0,
    unit: 'gbp-bn',
    methodologyTag: 'ONS-PSF-ESA2010',
    observedAt: '2026-12-20T00:00:00.000Z',
    geoRefs: GEO_GBR,
    falsificationCriteria: ['Await final expenditure release before evaluating fiscal balance identity.'],
  }),
  makeFixtureClaim({
    claimId: 'clm-gbr-fiscal-exp-2024',
    agency: 'uk-ons',
    publisher: 'Office for National Statistics UK (fixture)',
    url: 'https://www.ons.gov.uk/economy/governmentpublicsectorandtaxes',
    indicatorCode: 'gov_expenditure_gbp_bn',
    indicatorLabel: 'Total Managed Expenditure (GBP bn, preliminary unreleased)',
    entityCode: 'GBR',
    period: '2024',
    vintage: '2026-v1',
    value: null,
    unit: 'gbp-bn',
    methodologyTag: 'ONS-PSF-ESA2010',
    observedAt: '2026-12-20T00:00:00.000Z',
    geoRefs: GEO_GBR,
    falsificationCriteria: ['Verify published non-null value arrives in subsequent ONS release.'],
  }),
  makeFixtureClaim({
    claimId: 'clm-gbr-fiscal-bal-2024',
    agency: 'uk-ons',
    publisher: 'Office for National Statistics UK (fixture)',
    url: 'https://www.ons.gov.uk/economy/governmentpublicsectorandtaxes',
    indicatorCode: 'fiscal_balance_gbp_bn',
    indicatorLabel: 'Public Sector Net Borrowing (GBP bn, awaiting reconciliation)',
    entityCode: 'GBR',
    period: '2024',
    vintage: '2026-v1',
    value: null,
    unit: 'gbp-bn',
    methodologyTag: 'ONS-PSF-ESA2010',
    observedAt: '2026-12-20T00:00:00.000Z',
    geoRefs: GEO_GBR,
    falsificationCriteria: ['Evaluate net borrowing identity only once all three component claims are non-null.'],
  }),

  // ── 4. Revision Drift (vintage v1 vs revised v2) ───────────────────────────
  // Positive 1: JPN Real GDP QoQ Annualized (jp-cao) — 4/4 downward, mean -0.725 pp
  ...[
    { period: '2023-Q3', v1: 1.4, v2: 0.7 },
    { period: '2023-Q4', v1: 1.1, v2: 0.4 },
    { period: '2024-Q1', v1: 0.9, v2: 0.1 },
    { period: '2024-Q2', v1: 1.2, v2: 0.5 },
  ].flatMap((q) => [
    makeFixtureClaim({
      claimId: `clm-jpn-gdp-cao-${q.period}-v1`,
      agency: 'jp-cao',
      publisher: 'Cabinet Office Japan QE1 (fixture)',
      url: 'https://www.esri.cao.go.jp/en/sna/sokuhou/sokuhou_top.html',
      indicatorCode: 'real_gdp_qoq_annualized_pct',
      indicatorLabel: 'Real GDP Growth (QoQ Annualized, %)',
      entityCode: 'JPN',
      period: q.period,
      vintage: 'v1-prelim',
      value: q.v1,
      unit: 'pct',
      methodologyTag: 'JP-SNA-QE-2015',
      observedAt: '2026-12-20T00:00:00.000Z',
      geoRefs: GEO_JPN,
      falsificationCriteria: ['Extend window to 12+ quarters to verify whether downward QE1->QE2 revisions persist beyond inventory survey lag.'],
    }),
    makeFixtureClaim({
      claimId: `clm-jpn-gdp-cao-${q.period}-v2`,
      agency: 'jp-cao',
      publisher: 'Cabinet Office Japan QE2 (fixture)',
      url: 'https://www.esri.cao.go.jp/en/sna/sokuhou/sokuhou_top.html',
      indicatorCode: 'real_gdp_qoq_annualized_pct',
      indicatorLabel: 'Real GDP Growth (QoQ Annualized, %)',
      entityCode: 'JPN',
      period: q.period,
      vintage: 'v2-revised',
      value: q.v2,
      unit: 'pct',
      methodologyTag: 'JP-SNA-QE-2015',
      observedAt: '2026-12-20T00:00:00.000Z',
      geoRefs: GEO_JPN,
      falsificationCriteria: ['Test whether corporate capex (MOF FSS) late responses symmetrically explain the revision sign.'],
    }),
  ]),

  // Negative Control 4: USA Real GDP QoQ Annualized (us-bea) — mean drift 0.0, balanced signs
  ...[
    { period: '2023-Q3', v1: 2.8, v2: 2.9 },
    { period: '2023-Q4', v1: 3.1, v2: 3.0 },
    { period: '2024-Q1', v1: 1.6, v2: 1.7 },
    { period: '2024-Q2', v1: 2.8, v2: 2.7 },
  ].flatMap((q) => [
    makeFixtureClaim({
      claimId: `clm-usa-gdp-bea-${q.period}-v1`,
      agency: 'us-bea',
      publisher: 'US Bureau of Economic Analysis Advance (fixture)',
      url: 'https://www.bea.gov/data/gdp/gross-domestic-product',
      indicatorCode: 'real_gdp_qoq_annualized_pct',
      indicatorLabel: 'Real GDP Growth (QoQ Annualized, %)',
      entityCode: 'USA',
      period: q.period,
      vintage: 'v1-prelim',
      value: q.v1,
      unit: 'pct',
      methodologyTag: 'BEA-NIPA-2017',
      observedAt: '2026-12-20T00:00:00.000Z',
      geoRefs: GEO_USA,
      falsificationCriteria: ['Balanced +/-0.1 pp revisions indicate no systematic directional drift across this 4-quarter sample.'],
    }),
    makeFixtureClaim({
      claimId: `clm-usa-gdp-bea-${q.period}-v2`,
      agency: 'us-bea',
      publisher: 'US Bureau of Economic Analysis Third Estimate (fixture)',
      url: 'https://www.bea.gov/data/gdp/gross-domestic-product',
      indicatorCode: 'real_gdp_qoq_annualized_pct',
      indicatorLabel: 'Real GDP Growth (QoQ Annualized, %)',
      entityCode: 'USA',
      period: q.period,
      vintage: 'v2-revised',
      value: q.v2,
      unit: 'pct',
      methodologyTag: 'BEA-NIPA-2017',
      observedAt: '2026-12-20T00:00:00.000Z',
      geoRefs: GEO_USA,
      falsificationCriteria: ['Confirm revisions remain centered near zero over multi-year annual updates.'],
    }),
  ]),
]);

const INDICATOR_RULES: readonly ToukeiIndicatorRule[] = Object.freeze([
  {
    indicatorCode: 'gov_gross_debt_pct_gdp',
    improvementDirection: 'lower-is-better',
    crossAgencyToleranceAbs: 3.0,
    crossAgencyToleranceRelPct: 4.0,
    minShiftRelPct: 3.0,
    minShiftAbs: 2.0,
    minRevisionPeriods: 3,
    minRevisionSameSignRatio: 0.75,
    minMeanAbsRevisionDrift: 0.5,
  },
  {
    indicatorCode: 'cpi_annual_yoy_pct',
    improvementDirection: 'either',
    crossAgencyToleranceAbs: 0.5,
    crossAgencyToleranceRelPct: 10.0,
    minShiftRelPct: 5.0,
    minShiftAbs: 0.5,
    minRevisionPeriods: 3,
    minRevisionSameSignRatio: 0.75,
    minMeanAbsRevisionDrift: 0.2,
  },
  {
    indicatorCode: 'real_wage_index',
    improvementDirection: 'higher-is-better',
    crossAgencyToleranceAbs: 2.0,
    crossAgencyToleranceRelPct: 2.0,
    minShiftRelPct: 2.0,
    minShiftAbs: 1.5,
    minRevisionPeriods: 3,
    minRevisionSameSignRatio: 0.75,
    minMeanAbsRevisionDrift: 0.5,
  },
  {
    indicatorCode: 'unemployment_rate_pct',
    improvementDirection: 'lower-is-better',
    crossAgencyToleranceAbs: 0.3,
    crossAgencyToleranceRelPct: 5.0,
    minShiftRelPct: 5.0,
    minShiftAbs: 0.3,
    minRevisionPeriods: 3,
    minRevisionSameSignRatio: 0.75,
    minMeanAbsRevisionDrift: 0.2,
  },
  {
    indicatorCode: 'hicp_index',
    improvementDirection: 'either',
    crossAgencyToleranceAbs: 1.0,
    crossAgencyToleranceRelPct: 1.0,
    minShiftRelPct: 2.0,
    minShiftAbs: 1.0,
    minRevisionPeriods: 3,
    minRevisionSameSignRatio: 0.75,
    minMeanAbsRevisionDrift: 0.3,
  },
  {
    indicatorCode: 'real_gdp_qoq_annualized_pct',
    improvementDirection: 'higher-is-better',
    crossAgencyToleranceAbs: 0.5,
    crossAgencyToleranceRelPct: 10.0,
    minShiftRelPct: 5.0,
    minShiftAbs: 0.5,
    minRevisionPeriods: 3,
    minRevisionSameSignRatio: 0.75,
    minMeanAbsRevisionDrift: 0.3,
  },
]);

const IDENTITY_SPECS: readonly ToukeiIdentitySpec[] = Object.freeze([
  {
    identityId: 'id-jpn-cofog-2024',
    kind: 'sum-of-components',
    entityCode: 'JPN',
    indicatorCode: 'cofog_total_expenditure_jpy_tn',
    period: '2024',
    label: 'JPN 2024 COFOG Total vs 5 Major Functional Divisions',
    reportedClaimId: 'clm-jpn-cofog-total-2024',
    componentClaimIds: [
      'clm-jpn-cofog-soc-2024',
      'clm-jpn-cofog-health-2024',
      'clm-jpn-cofog-gps-2024',
      'clm-jpn-cofog-edu-2024',
      'clm-jpn-cofog-econ-2024',
    ],
    toleranceAbs: 1.0,
    toleranceRelPct: 1.0,
    unit: 'jpy-tn',
    benignExplanations: [
      'Unenumerated COFOG divisions (defense, public order, environment, housing, recreation) account for the difference.',
      'Statistical discrepancy or rounding across consolidated central and local accounts.',
    ],
    falsificationCriteria: [
      'Sum all 10 published COFOG divisions and verify residual falls within 1.0 JPY tn (1.0%).',
    ],
    geoRefs: GEO_JPN,
  },
  {
    identityId: 'id-deu-pop-balance-2024',
    kind: 'stock-flow',
    entityCode: 'DEU',
    indicatorCode: 'population_thousands',
    period: '2024',
    label: 'DEU 2023->2024 Population Stock-Flow Balance',
    reportedClaimId: 'clm-deu-pop-close-2024',
    openingClaimId: 'clm-deu-pop-open-2023',
    inflowClaimIds: ['clm-deu-pop-births-2024', 'clm-deu-pop-netmig-2024'],
    outflowClaimIds: ['clm-deu-pop-deaths-2024'],
    toleranceAbs: 50,
    unit: 'thousands',
    benignExplanations: [
      'Census re-benchmarking adjustment applied to closing stock without retrospective flow redistribution.',
      'Late municipal register deregistrations or reporting lag in net migration estimates.',
    ],
    falsificationCriteria: [
      'Confirm Destatis published census/register adjustment line item equals the +256k residual within 50k.',
    ],
    geoRefs: GEO_DEU,
  },
  {
    identityId: 'id-fra-fiscal-balance-2024',
    kind: 'difference',
    entityCode: 'FRA',
    indicatorCode: 'fiscal_balance_eur_bn',
    period: '2024',
    label: 'FRA 2024 Fiscal Balance = Revenue - Expenditure',
    reportedClaimId: 'clm-fra-fiscal-bal-2024',
    minuendClaimId: 'clm-fra-fiscal-rev-2024',
    subtrahendClaimId: 'clm-fra-fiscal-exp-2024',
    toleranceAbs: 0.5,
    unit: 'eur-bn',
    benignExplanations: [
      'Minor rounding in published EUR bn aggregates.',
    ],
    falsificationCriteria: [
      'Verify revised ESA2010 EDP release keeps |balance - (revenue - expenditure)| <= 0.5 EUR bn.',
    ],
    geoRefs: GEO_FRA,
  },
  {
    identityId: 'id-gbr-fiscal-balance-2024',
    kind: 'difference',
    entityCode: 'GBR',
    indicatorCode: 'fiscal_balance_gbp_bn',
    period: '2024',
    label: 'GBR 2024 Fiscal Balance (preliminary unmeasured control)',
    reportedClaimId: 'clm-gbr-fiscal-bal-2024',
    minuendClaimId: 'clm-gbr-fiscal-rev-2024',
    subtrahendClaimId: 'clm-gbr-fiscal-exp-2024',
    toleranceAbs: 0.5,
    unit: 'gbp-bn',
    benignExplanations: [
      'Preliminary release has not yet published non-null expenditure and net borrowing totals.',
    ],
    falsificationCriteria: [
      'Re-run identity check once expenditure and net borrowing claims publish non-null values.',
    ],
    geoRefs: GEO_GBR,
  },
]);

export const TOUKEI_CURATED_FIXTURE: ToukeiFixtureDataset = Object.freeze({
  label: 'curated-official-stats-fixture',
  liveTelemetry: false,
  storageBackend: 'local-fixture',
  claims: CLAIMS,
  indicatorRules: INDICATOR_RULES,
  identitySpecs: IDENTITY_SPECS,
});
