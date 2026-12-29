// Kensho L0 3D _GlobeView Export CLI (codex:AWAI-4761 / parent AWAI-4721).
//
// Emits deterministic L0 Earth surface 3D _GlobeView projection JSON from the
// curated official-statistics fixture, verifies catalog compatibility against
// ontology/catalog/domain-catalog.mts (read-only), and records a 5-scale lazy LOD
// verification matrix proving L1-L4 skip with 0 bundle reads and 0 compute.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DOMAIN_CATALOG } from '../ontology/catalog/domain-catalog.mts';
import { COSMIC_SCALES, type CosmicScaleId } from '../ontology/cosmic-frame/cosmic-ephemeris.mts';
import type { EarthMapProjectionMode } from '../web/src/earth-map/projection-mode.mts';
import {
  KENSHO_CATALOG_REGISTRATION,
  verifyKenshoCatalogAgainstDomainCatalog,
  verifyKenshoCatalogRegistration,
} from '../src/ontology/kensho-catalog-entry.mts';
import {
  assertNoForbiddenVerdictFields,
  type KenshoBundle,
} from '../src/ontology/kensho-schema.mts';
import { TOUKEI_CURATED_FIXTURE } from '../src/kensho/toukei-fixture.mts';
import { runToukeiContradictionAudit } from '../src/kensho/toukei-contradiction.mts';
import { buildToukeiAuditSnapshot } from '../src/kensho/toukei-sql.mts';
import {
  projectKenshoGlobeView,
  validateKenshoGlobeProjection,
  type KenshoGlobeProjectionResult,
} from '../src/kensho/kensho-globe-projection.mts';

export const DEFAULT_EXPORT_EVALUATED_AT = '2026-12-27T00:00:00.000Z' as const;
export const KENSHO_GLOBE_EXPORT_SCHEMA = 'awai.kensho.l0-globe-export.v1' as const;

export interface LazyLodScaleMatrixEntry {
  readonly scale: CosmicScaleId;
  readonly scaleLevel: 0 | 1 | 2 | 3 | 4;
  readonly status: 'projected' | 'skipped-inactive-scale';
  readonly computed: boolean;
  readonly getBundleCalls: number;
  readonly itemsProcessed: number;
  readonly pointCount: number;
  readonly arcCount: number;
  readonly projectionDigest: string | null;
}

export interface KenshoGlobeExportPayload {
  readonly exportSchema: typeof KENSHO_GLOBE_EXPORT_SCHEMA;
  readonly scope: 'codex:AWAI-4761';
  readonly parentIssue: 'AWAI-4721';
  readonly closedDeferredSync: 'codex:AWAI-4722';
  readonly fixtureLabel: string;
  readonly liveTelemetry: false;
  readonly evaluatedAt: string;
  readonly snapshotBasisCid: string;
  readonly inputDigest: string;
  readonly catalogRegistration: {
    readonly domainId: string;
    readonly rid: string;
    readonly ddlSha256: string;
    readonly descriptorDigest: string;
    readonly verifiedTableCount: number;
    readonly existingDomainCatalogCount: number;
    readonly projectedMergedDomainCount: number;
    readonly crossDomainBridgeCount: number;
    readonly selfCheckOk: boolean;
    readonly domainCatalogCompatible: boolean;
  };
  readonly lazyLodScaleMatrix: readonly LazyLodScaleMatrixEntry[];
  readonly projection: KenshoGlobeProjectionResult;
  readonly projectionValid: boolean;
  readonly guardrails: {
    readonly proposalOnly: true;
    readonly grantsAuthority: false;
    readonly dataEqualsAuthority: false;
    readonly piiExcluded: true;
    readonly r2Used: false;
    readonly durableObjectsUsed: false;
    readonly fullTextBytesHeld: 0;
    readonly externalApisUsed: false;
    readonly nonAccusatoryPolicyPassed: true;
  };
}

export function buildKenshoGlobeExportPayload(opts: {
  scale?: string;
  projectionMode?: EarthMapProjectionMode;
  evaluatedAt?: string;
} = {}): KenshoGlobeExportPayload {
  const scale = opts.scale ?? 'earth';
  const projectionMode: EarthMapProjectionMode = opts.projectionMode ?? 'globe';
  const evaluatedAt = opts.evaluatedAt ?? DEFAULT_EXPORT_EVALUATED_AT;

  const audit = runToukeiContradictionAudit({
    claims: TOUKEI_CURATED_FIXTURE.claims,
    indicatorRules: TOUKEI_CURATED_FIXTURE.indicatorRules,
    identitySpecs: TOUKEI_CURATED_FIXTURE.identitySpecs,
    evaluatedAt,
  });
  const bundle: KenshoBundle = {
    claims: audit.claims,
    disagreements: audit.disagreements,
    findings: audit.findings,
    allocationPlans: audit.allocationPlans,
  };
  const snapshot = buildToukeiAuditSnapshot(audit);

  const selfCheck = verifyKenshoCatalogRegistration(KENSHO_CATALOG_REGISTRATION);
  const compatCheck = verifyKenshoCatalogAgainstDomainCatalog(DOMAIN_CATALOG, KENSHO_CATALOG_REGISTRATION);
  if (!selfCheck.ok) {
    throw new Error(`kensho-catalog-selfcheck-failed: ${selfCheck.issues.map((i) => `${i.path}: ${i.code}`).join('; ')}`);
  }
  if (!compatCheck.ok) {
    throw new Error(`kensho-catalog-compat-failed: ${compatCheck.issues.map((i) => `${i.path}: ${i.code}`).join('; ')}`);
  }

  const projection = projectKenshoGlobeView({ scale, projectionMode, bundle });
  const projValidation = validateKenshoGlobeProjection(projection);
  if (!projValidation.ok) {
    throw new Error(
      `kensho-globe-projection-invalid: ${projValidation.issues.map((i) => `${i.path}: ${i.code}`).join('; ')}`,
    );
  }

  const lazyLodScaleMatrix: LazyLodScaleMatrixEntry[] = COSMIC_SCALES.map((s) => {
    let getBundleCalls = 0;
    const res = projectKenshoGlobeView({
      scale: s,
      projectionMode,
      getBundle: () => {
        getBundleCalls += 1;
        return bundle;
      },
    });
    return {
      scale: res.scale,
      scaleLevel: res.scaleLevel,
      status: res.status,
      computed: res.computed,
      getBundleCalls,
      itemsProcessed: res.computeBudgetReceipt.itemsProcessed,
      pointCount: res.points.length,
      arcCount: res.arcs.length,
      projectionDigest: res.projectionDigest,
    };
  });

  if (projection.guardrails.fullTextBytesHeld !== 0) {
    throw new Error(
      `kensho-globe-export-failed: expected fullTextBytesHeld=0, got ${projection.guardrails.fullTextBytesHeld}`,
    );
  }

  const payload: KenshoGlobeExportPayload = {
    exportSchema: KENSHO_GLOBE_EXPORT_SCHEMA,
    scope: 'codex:AWAI-4761',
    parentIssue: 'AWAI-4721',
    closedDeferredSync: 'codex:AWAI-4722',
    fixtureLabel: TOUKEI_CURATED_FIXTURE.label,
    liveTelemetry: false,
    evaluatedAt,
    snapshotBasisCid: snapshot.basisCid,
    inputDigest: audit.inputDigest,
    catalogRegistration: {
      domainId: KENSHO_CATALOG_REGISTRATION.domainEntry.domainId,
      rid: KENSHO_CATALOG_REGISTRATION.domainEntry.rid,
      ddlSha256: KENSHO_CATALOG_REGISTRATION.ddlSha256,
      descriptorDigest: KENSHO_CATALOG_REGISTRATION.descriptorDigest,
      verifiedTableCount: selfCheck.verifiedTableCount,
      existingDomainCatalogCount: DOMAIN_CATALOG.length,
      projectedMergedDomainCount: compatCheck.totalDomainCount,
      crossDomainBridgeCount: KENSHO_CATALOG_REGISTRATION.crossDomainBridges.length,
      selfCheckOk: selfCheck.ok,
      domainCatalogCompatible: compatCheck.ok,
    },
    lazyLodScaleMatrix,
    projection,
    projectionValid: projValidation.ok,
    guardrails: {
      proposalOnly: true,
      grantsAuthority: false,
      dataEqualsAuthority: false,
      piiExcluded: true,
      r2Used: false,
      durableObjectsUsed: false,
      fullTextBytesHeld: 0,
      externalApisUsed: false,
      nonAccusatoryPolicyPassed: true,
    },
  };

  const verdictIssues = assertNoForbiddenVerdictFields(payload);
  if (verdictIssues.length > 0) {
    throw new Error(
      `kensho-globe-export-verdict-field: ${verdictIssues[0].path}: ${verdictIssues[0].message}`,
    );
  }

  return payload;
}

function parseArgs(argv: string[]): {
  scale: string;
  projectionMode: EarthMapProjectionMode;
  evaluatedAt: string;
  outPath: string | null;
  check: boolean;
} {
  let scale = 'earth';
  let projectionMode: EarthMapProjectionMode = 'globe';
  let evaluatedAt: string = DEFAULT_EXPORT_EVALUATED_AT;
  let outPath: string | null = null;
  let check = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--scale' && i + 1 < argv.length) scale = argv[++i];
    else if (arg === '--projection' && i + 1 < argv.length) {
      const p = argv[++i];
      if (p !== 'globe' && p !== '2d') {
        throw new Error(`Invalid --projection value "${p}" (expected globe or 2d)`);
      }
      projectionMode = p;
    } else if (arg === '--evaluated-at' && i + 1 < argv.length) evaluatedAt = argv[++i];
    else if (arg === '--out' && i + 1 < argv.length) outPath = argv[++i];
    else if (arg === '--check') check = true;
    else throw new Error(`Unknown CLI argument: ${arg}`);
  }
  return { scale, projectionMode, evaluatedAt, outPath, check };
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const payload = buildKenshoGlobeExportPayload({
    scale: args.scale,
    projectionMode: args.projectionMode,
    evaluatedAt: args.evaluatedAt,
  });

  if (args.check) {
    if (!payload.catalogRegistration.selfCheckOk || !payload.catalogRegistration.domainCatalogCompatible) {
      throw new Error('Export check failed: catalog registration verification failed');
    }
    if (!payload.projectionValid) {
      throw new Error('Export check failed: projection validation failed');
    }
    const l0 = payload.lazyLodScaleMatrix.find((e) => e.scale === 'earth');
    if (!l0 || !l0.computed || l0.getBundleCalls !== 1) {
      throw new Error('Export check failed: L0 earth entry must compute with getBundleCalls=1');
    }
    for (const entry of payload.lazyLodScaleMatrix) {
      if (entry.scale === 'earth') continue;
      if (entry.computed || entry.getBundleCalls !== 0 || entry.itemsProcessed !== 0 || entry.pointCount !== 0 || entry.arcCount !== 0) {
        throw new Error(`Export check failed: scale ${entry.scale} must skip with 0 reads and 0 compute`);
      }
    }
    if (
      payload.guardrails.proposalOnly !== true
      || payload.guardrails.dataEqualsAuthority !== false
      || payload.guardrails.piiExcluded !== true
      || payload.guardrails.r2Used !== false
      || payload.guardrails.fullTextBytesHeld !== 0
      || payload.guardrails.externalApisUsed !== false
      || payload.guardrails.nonAccusatoryPolicyPassed !== true
    ) {
      throw new Error('Export check failed: guardrail invariant violated');
    }
  }

  const json = JSON.stringify(payload, null, 2) + '\n';
  if (args.outPath) {
    mkdirSync(path.dirname(args.outPath), { recursive: true });
    writeFileSync(args.outPath, json, 'utf8');
  } else {
    process.stdout.write(json);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
