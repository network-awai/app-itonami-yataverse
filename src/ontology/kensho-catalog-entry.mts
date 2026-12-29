// Kensho Declarative Catalog Registration Descriptor (codex:AWAI-4761 / parent AWAI-4721).
//
// Matches the canonical ontology/catalog/domain-catalog.mts entry shape verbatim so
// Kensho can be imported into DOMAIN_CATALOG with zero friction once PR #554 merges,
// without touching domain-catalog.mts or any shared file in this PR.
//
// NOTE: src/ontology/entity-sql-catalog.mts does not exist on main; the canonical
// catalog registry in this repository is ontology/catalog/domain-catalog.mts.
//
// Data != Authority: proposalOnly=true, grantsAuthority=false, dataEqualsAuthority=false,
// piiExcluded=true, r2Used=false, durableObjectsUsed=false, fullTextBytesHeld=0.
import {
  validateDomainCatalog,
  type CrossDomainBridge,
  type DomainCatalogEntry,
  type DomainLinkType,
  type DomainObjectType,
} from '../../ontology/catalog/domain-catalog.mts';
import {
  KENSHO_DDL_SHA256,
  KENSHO_DDL_STATEMENTS,
  KENSHO_GUARDRAILS,
  KENSHO_ONTOLOGY_ID,
  KENSHO_ONTOLOGY_RID,
  KENSHO_PRIMARY_KEYS,
  KENSHO_RELATIONS,
  KENSHO_SCHEMA_VERSION,
  KENSHO_TABLE_NAMES,
  KENSHO_TABLE_SCHEMAS,
  KENSHO_TITLE_PROPERTIES,
  assertNoForbiddenVerdictFields,
  canonicalJsonStringify,
  kenshoAllowedSources,
  kenshoConnectorId,
  kenshoConnectors,
  sha256Prefixed,
  type KenshoColumnDef,
  type KenshoRelationSpec,
  type KenshoTableName,
  type ValidationIssue,
} from './kensho-schema.mts';

export const KENSHO_CATALOG_ENTRY_SCHEMA = 'awai.kensho.catalog-entry.v1' as const;
export const KENSHO_FIXTURE_SNAPSHOT_BASIS_CID =
  'bafyreicuiki623t76eyxu7zaux2yuvslkoh5hkfogbqmk3ojhdq6l6bu2i' as const;
export const KENSHO_FIXTURE_SNAPSHOT_OBSERVED_AT = '2026-12-27T13:53:04.631Z' as const;
export const KENSHO_FIXTURE_ENTITY_COUNT = 60 as const;

const OBJECT_TYPE_DESCRIPTIONS: Readonly<Record<KenshoTableName, string>> = Object.freeze({
  KenshoSourceClaim:
    'A normalized public official-statistics source claim with methodology metadata, digest-pinned sourceRefs, and optional WGS-84 geoRefs.',
  KenshoDisagreement:
    'A deterministic cross-agency divergence, methodology shift, identity break, or revision drift record with competing benign explanations.',
  KenshoFinding:
    'A non-accusatory reconciliation finding (hypothesis or disagreement) carrying falsificationCriteria, benign explanations, and L0 geoRefs.',
  KenshoAllocationPlan:
    'A bounded verification effort or Murakumo slot allocation proposal reserving fleet headroom (proposalOnly=true).',
});

const DEFAULT_SQL_PRESET =
  'SELECT findingId, detectorKind, entityCode, indicatorCode, period, severityBand, epistemicStatus, primaryLat, primaryLon FROM KenshoFinding ORDER BY entityCode ASC, findingId ASC LIMIT 25';

function makeObjectType(tableName: KenshoTableName): DomainObjectType {
  return Object.freeze({
    apiName: tableName,
    rid: `ri.ontology.yataverse.domain-${KENSHO_ONTOLOGY_ID}.${tableName.toLowerCase()}`,
    primaryKey: KENSHO_PRIMARY_KEYS[tableName],
    displayProperty: KENSHO_TITLE_PROPERTIES[tableName],
    description: OBJECT_TYPE_DESCRIPTIONS[tableName],
  });
}

function makeLinkType(
  apiName: string,
  fromDomain: string,
  fromType: string,
  toDomain: string,
  toType: string,
  relationKind: string,
  evidenceStatus: DomainLinkType['evidenceStatus'],
): DomainLinkType {
  return Object.freeze({
    apiName,
    rid: `ri.ontology.yataverse.domain-link.${apiName.toLowerCase()}`,
    fromDomain,
    fromType,
    toDomain,
    toType,
    relationKind,
    crossDomain: fromDomain !== toDomain,
    evidenceStatus,
  });
}

export const KENSHO_DOMAIN_CATALOG_ENTRY: DomainCatalogEntry = Object.freeze({
  domainId: KENSHO_ONTOLOGY_ID,
  rid: `ri.ontology.yataverse.domain.${KENSHO_ONTOLOGY_ID}`,
  displayName: 'Kensho Statistical Verification (kensho)',
  displayNameJa: '検証・統計突合オントロジー',
  description:
    'Read-only official-statistics verification ontology across 4 tables (KenshoSourceClaim, KenshoDisagreement, KenshoFinding, KenshoAllocationPlan) with Palantir-dialect Ontology SQL, L0 Earth 3D _GlobeView geo projection, strict Data != Authority guardrails, and zero verdict/guilt/accusation scores.',
  sourceRepo: 'network-awai/app-itonami-yataverse',
  sourceRef: 'src/ontology/kensho-schema.mts',
  observedAt: KENSHO_FIXTURE_SNAPSHOT_OBSERVED_AT,
  entityCount: KENSHO_FIXTURE_ENTITY_COUNT,
  shardCount: null,
  bytesStored: null,
  license: 'Apache-2.0 (ontology schema and metadata-only curated fixture; fullTextBytesHeld=0)',
  commercialOk: true,
  objectTypes: KENSHO_TABLE_NAMES.map((tableName) => makeObjectType(tableName)),
  linkTypes: [
    makeLinkType(
      'disagreement-left-claim',
      KENSHO_ONTOLOGY_ID,
      'KenshoSourceClaim',
      KENSHO_ONTOLOGY_ID,
      'KenshoDisagreement',
      'left-claim-of',
      'observed',
    ),
    makeLinkType(
      'finding-disagreement',
      KENSHO_ONTOLOGY_ID,
      'KenshoDisagreement',
      KENSHO_ONTOLOGY_ID,
      'KenshoFinding',
      'synthesized-from',
      'observed',
    ),
    makeLinkType(
      'plan-targets-finding',
      KENSHO_ONTOLOGY_ID,
      'KenshoAllocationPlan',
      KENSHO_ONTOLOGY_ID,
      'KenshoFinding',
      'allocates-verification-for',
      'hypothesis',
    ),
    makeLinkType(
      'kensho-finding-geo-anchor',
      KENSHO_ONTOLOGY_ID,
      'KenshoFinding',
      'geospatial',
      'GeoFeature',
      'geo-anchored-in',
      'schema-bridge',
    ),
    makeLinkType(
      'kensho-claim-country-sekai',
      KENSHO_ONTOLOGY_ID,
      'KenshoSourceClaim',
      'sekai',
      'Country',
      'measures-country',
      'schema-bridge',
    ),
  ],
  storagePlane: 'seeded-snapshot',
  queryability: 'metadata-only',
  queryabilityReason:
    'Verified in-repo DAG-CBOR curated fixture snapshot (basisCid pinned, 45 claims + 7 disagreements + 7 findings + 1 allocation plan = 60 rows, b2Compatible=true, r2Used=false, durableObjectsUsed=false, fullTextBytesHeld=0); declarative registration descriptor is ready for zero-friction import into ontology/catalog/domain-catalog.mts once PR #554 merges.',
  basisCid: KENSHO_FIXTURE_SNAPSHOT_BASIS_CID,
  defaultSqlPreset: DEFAULT_SQL_PRESET,
});

export const KENSHO_CROSS_DOMAIN_BRIDGES: readonly CrossDomainBridge[] = Object.freeze([
  Object.freeze({
    apiName: 'kensho-finding-geo-anchor',
    fromDomain: KENSHO_ONTOLOGY_ID,
    fromType: 'KenshoFinding',
    toDomain: 'geospatial',
    toType: 'GeoFeature',
    relationKind: 'geo-anchored-in',
    evidenceStatus: 'schema-bridge',
    sourceRef: 'src/ontology/kensho-catalog-entry.mts',
  }),
  Object.freeze({
    apiName: 'kensho-claim-country-sekai',
    fromDomain: KENSHO_ONTOLOGY_ID,
    fromType: 'KenshoSourceClaim',
    toDomain: 'sekai',
    toType: 'Country',
    relationKind: 'measures-country',
    evidenceStatus: 'schema-bridge',
    sourceRef: 'src/ontology/kensho-catalog-entry.mts',
  }),
]);

export interface KenshoCatalogTableDescriptor {
  readonly tableName: KenshoTableName;
  readonly connectorId: string;
  readonly primaryKey: string;
  readonly titleProperty: string;
  readonly columnCount: number;
  readonly columns: readonly KenshoColumnDef[];
  readonly ddlSha256: string;
  readonly kotobaType: string;
}

export interface KenshoCatalogL0GlobeTarget {
  readonly activeScale: 'earth';
  readonly scaleLevel: 0;
  readonly frameId: 'ITRF-WGS84';
  readonly projectionMode: 'globe';
  readonly deckView: '_GlobeView';
  readonly skippedScales: readonly ['earth-moon', 'solar-system', 'milky-way', 'cosmos'];
}

export interface KenshoCatalogGuardrails {
  readonly schemaVersion: typeof KENSHO_SCHEMA_VERSION;
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly dataEqualsAuthority: false;
  readonly piiExcluded: true;
  readonly r2Used: false;
  readonly durableObjectsUsed: false;
  readonly b2BackedOnly: true;
  readonly defaultPayloadRetentionMode: 'metadata-only';
  readonly defaultFullTextBytesHeld: 0;
  readonly fullTextBytesHeld: 0;
  readonly requiresOwnerForRead: false;
}

export interface KenshoCatalogRegistration {
  readonly schemaVersion: typeof KENSHO_SCHEMA_VERSION;
  readonly catalogEntrySchema: typeof KENSHO_CATALOG_ENTRY_SCHEMA;
  readonly ontologyId: typeof KENSHO_ONTOLOGY_ID;
  readonly ontologyRid: typeof KENSHO_ONTOLOGY_RID;
  readonly ddlSha256: typeof KENSHO_DDL_SHA256;
  readonly domainEntry: DomainCatalogEntry;
  readonly crossDomainBridges: readonly CrossDomainBridge[];
  readonly tables: readonly KenshoCatalogTableDescriptor[];
  readonly connectors: readonly {
    readonly id: string;
    readonly name: KenshoTableName;
    readonly objectType: KenshoTableName;
    readonly status: 'implemented';
  }[];
  readonly allowedSources: readonly string[];
  readonly relations: readonly KenshoRelationSpec[];
  readonly l0GlobeTarget: KenshoCatalogL0GlobeTarget;
  readonly guardrails: KenshoCatalogGuardrails;
  readonly descriptorDigest: string;
}

export type KenshoCatalogRegistrationBody = Omit<KenshoCatalogRegistration, 'descriptorDigest'>;

export function computeKenshoCatalogDescriptorDigest(
  body: KenshoCatalogRegistrationBody,
): string {
  return sha256Prefixed(canonicalJsonStringify(body));
}

const KENSHO_CATALOG_TABLES: readonly KenshoCatalogTableDescriptor[] = Object.freeze(
  KENSHO_TABLE_NAMES.map((tableName) =>
    Object.freeze({
      tableName,
      connectorId: kenshoConnectorId(tableName),
      primaryKey: KENSHO_PRIMARY_KEYS[tableName],
      titleProperty: KENSHO_TITLE_PROPERTIES[tableName],
      columnCount: KENSHO_TABLE_SCHEMAS[tableName].length,
      columns: Object.freeze(KENSHO_TABLE_SCHEMAS[tableName].map((c) => Object.freeze({ name: c.name, type: c.type }))),
      ddlSha256: sha256Prefixed(KENSHO_DDL_STATEMENTS[tableName]),
      kotobaType: `:kensho/${tableName}`,
    }),
  ),
);

const KENSHO_CATALOG_BODY: KenshoCatalogRegistrationBody = Object.freeze({
  schemaVersion: KENSHO_SCHEMA_VERSION,
  catalogEntrySchema: KENSHO_CATALOG_ENTRY_SCHEMA,
  ontologyId: KENSHO_ONTOLOGY_ID,
  ontologyRid: KENSHO_ONTOLOGY_RID,
  ddlSha256: KENSHO_DDL_SHA256,
  domainEntry: KENSHO_DOMAIN_CATALOG_ENTRY,
  crossDomainBridges: KENSHO_CROSS_DOMAIN_BRIDGES,
  tables: KENSHO_CATALOG_TABLES,
  connectors: Object.freeze(kenshoConnectors().map((c) => Object.freeze({ ...c }))),
  allowedSources: Object.freeze(kenshoAllowedSources()),
  relations: KENSHO_RELATIONS,
  l0GlobeTarget: Object.freeze({
    activeScale: 'earth' as const,
    scaleLevel: 0 as const,
    frameId: 'ITRF-WGS84' as const,
    projectionMode: 'globe' as const,
    deckView: '_GlobeView' as const,
    skippedScales: Object.freeze(['earth-moon', 'solar-system', 'milky-way', 'cosmos'] as const),
  }),
  guardrails: Object.freeze({
    ...KENSHO_GUARDRAILS,
    fullTextBytesHeld: 0 as const,
    requiresOwnerForRead: false as const,
  }),
});

export const KENSHO_CATALOG_REGISTRATION: KenshoCatalogRegistration = Object.freeze({
  ...KENSHO_CATALOG_BODY,
  descriptorDigest: computeKenshoCatalogDescriptorDigest(KENSHO_CATALOG_BODY),
});

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export type KenshoCatalogVerificationResult =
  | {
      ok: true;
      descriptorDigest: string;
      ddlSha256: string;
      verifiedTableCount: number;
      issues: [];
    }
  | {
      ok: false;
      issues: ValidationIssue[];
    };

export type KenshoDomainCatalogCompatibilityResult =
  | {
      ok: true;
      totalDomainCount: number;
      issues: [];
    }
  | {
      ok: false;
      issues: ValidationIssue[];
    };

/** Fail-closed verifier checking descriptor schema, DDL digests, RIDs, bridges, guardrails, and digest. */
export function verifyKenshoCatalogRegistration(
  registration: unknown = KENSHO_CATALOG_REGISTRATION,
): KenshoCatalogVerificationResult {
  if (!isPlainRecord(registration)) {
    return {
      ok: false,
      issues: [{ code: 'invalid-registration', path: '$', message: 'registration must be a plain object' }],
    };
  }

  const issues: ValidationIssue[] = [];
  issues.push(...assertNoForbiddenVerdictFields(registration));

  if (registration.schemaVersion !== KENSHO_SCHEMA_VERSION) {
    issues.push({
      code: 'schema-version-mismatch',
      path: 'schemaVersion',
      message: `expected ${KENSHO_SCHEMA_VERSION}, got ${String(registration.schemaVersion)}`,
    });
  }
  if (registration.catalogEntrySchema !== KENSHO_CATALOG_ENTRY_SCHEMA) {
    issues.push({
      code: 'catalog-entry-schema-mismatch',
      path: 'catalogEntrySchema',
      message: `expected ${KENSHO_CATALOG_ENTRY_SCHEMA}, got ${String(registration.catalogEntrySchema)}`,
    });
  }
  if (registration.ontologyId !== KENSHO_ONTOLOGY_ID) {
    issues.push({
      code: 'ontology-id-mismatch',
      path: 'ontologyId',
      message: `expected ${KENSHO_ONTOLOGY_ID}, got ${String(registration.ontologyId)}`,
    });
  }
  if (registration.ontologyRid !== KENSHO_ONTOLOGY_RID) {
    issues.push({
      code: 'ontology-rid-mismatch',
      path: 'ontologyRid',
      message: `expected ${KENSHO_ONTOLOGY_RID}, got ${String(registration.ontologyRid)}`,
    });
  }
  if (registration.ddlSha256 !== KENSHO_DDL_SHA256) {
    issues.push({
      code: 'ddl-sha256-mismatch',
      path: 'ddlSha256',
      message: `expected ${KENSHO_DDL_SHA256}, got ${String(registration.ddlSha256)}`,
    });
  }

  // Validate embedded domainEntry via canonical domain-catalog validator.
  const domainEntry = registration.domainEntry;
  try {
    validateDomainCatalog([domainEntry as DomainCatalogEntry]);
  } catch (err) {
    issues.push({
      code: 'domain-catalog-validation-failed',
      path: 'domainEntry',
      message: err instanceof Error ? err.message : String(err),
    });
  }

  // Validate guardrails strictly fail-closed.
  const guardrails = registration.guardrails;
  if (!isPlainRecord(guardrails)) {
    issues.push({ code: 'missing-guardrails', path: 'guardrails', message: 'guardrails object is required' });
  } else {
    if (guardrails.proposalOnly !== true) {
      issues.push({ code: 'proposal-only-required', path: 'guardrails.proposalOnly', message: 'proposalOnly must be true' });
    }
    if (guardrails.grantsAuthority !== false) {
      issues.push({ code: 'grants-authority-forbidden', path: 'guardrails.grantsAuthority', message: 'grantsAuthority must be false' });
    }
    if (guardrails.dataEqualsAuthority !== false) {
      issues.push({ code: 'data-equals-authority-forbidden', path: 'guardrails.dataEqualsAuthority', message: 'dataEqualsAuthority must be false' });
    }
    if (guardrails.piiExcluded !== true) {
      issues.push({ code: 'pii-excluded-required', path: 'guardrails.piiExcluded', message: 'piiExcluded must be true' });
    }
    if (guardrails.r2Used !== false) {
      issues.push({ code: 'r2-used-forbidden', path: 'guardrails.r2Used', message: 'r2Used must be false' });
    }
    if (guardrails.durableObjectsUsed !== false) {
      issues.push({ code: 'durable-objects-forbidden', path: 'guardrails.durableObjectsUsed', message: 'durableObjectsUsed must be false' });
    }
    if (guardrails.b2BackedOnly !== true) {
      issues.push({ code: 'b2-backed-required', path: 'guardrails.b2BackedOnly', message: 'b2BackedOnly must be true' });
    }
    if (guardrails.fullTextBytesHeld !== 0) {
      issues.push({ code: 'full-text-bytes-nonzero', path: 'guardrails.fullTextBytesHeld', message: 'fullTextBytesHeld must be 0 in catalog metadata descriptor' });
    }
    if (guardrails.requiresOwnerForRead !== false) {
      issues.push({ code: 'unexpected-owner-gate', path: 'guardrails.requiresOwnerForRead', message: 'requiresOwnerForRead must be false' });
    }
  }

  // Validate table descriptors and domainEntry objectTypes alignment.
  const tables = Array.isArray(registration.tables) ? registration.tables : null;
  let verifiedTableCount = 0;
  if (!tables || tables.length !== KENSHO_TABLE_NAMES.length) {
    issues.push({
      code: 'table-count-mismatch',
      path: 'tables',
      message: `expected ${KENSHO_TABLE_NAMES.length} tables`,
    });
  } else {
    const byName = new Map<string, Record<string, unknown>>();
    for (let i = 0; i < tables.length; i++) {
      const t = tables[i];
      if (!isPlainRecord(t) || typeof t.tableName !== 'string') {
        issues.push({ code: 'invalid-table-descriptor', path: `tables[${i}]`, message: 'table descriptor must be an object with tableName' });
        continue;
      }
      byName.set(t.tableName, t);
    }

    const objectTypes = isPlainRecord(domainEntry) && Array.isArray(domainEntry.objectTypes)
      ? domainEntry.objectTypes
      : [];
    const objByName = new Map<string, Record<string, unknown>>();
    for (const ot of objectTypes) {
      if (isPlainRecord(ot) && typeof ot.apiName === 'string') objByName.set(ot.apiName, ot);
    }

    for (const tableName of KENSHO_TABLE_NAMES) {
      const t = byName.get(tableName);
      if (!t) {
        issues.push({ code: 'missing-table-descriptor', path: `tables.${tableName}`, message: `missing table descriptor for ${tableName}` });
        continue;
      }
      const expectedPk = KENSHO_PRIMARY_KEYS[tableName];
      const expectedTitle = KENSHO_TITLE_PROPERTIES[tableName];
      const expectedCols = KENSHO_TABLE_SCHEMAS[tableName];
      const expectedDdlSha = sha256Prefixed(KENSHO_DDL_STATEMENTS[tableName]);
      const expectedConnectorId = kenshoConnectorId(tableName);
      const expectedObjRid = `ri.ontology.yataverse.domain-${KENSHO_ONTOLOGY_ID}.${tableName.toLowerCase()}`;

      let tableOk = true;
      if (t.connectorId !== expectedConnectorId) {
        tableOk = false;
        issues.push({ code: 'connector-id-mismatch', path: `tables.${tableName}.connectorId`, message: `expected ${expectedConnectorId}` });
      }
      if (t.primaryKey !== expectedPk) {
        tableOk = false;
        issues.push({ code: 'primary-key-mismatch', path: `tables.${tableName}.primaryKey`, message: `expected ${expectedPk}` });
      }
      if (t.titleProperty !== expectedTitle) {
        tableOk = false;
        issues.push({ code: 'title-property-mismatch', path: `tables.${tableName}.titleProperty`, message: `expected ${expectedTitle}` });
      }
      if (t.ddlSha256 !== expectedDdlSha) {
        tableOk = false;
        issues.push({ code: 'table-ddl-sha256-mismatch', path: `tables.${tableName}.ddlSha256`, message: `expected ${expectedDdlSha}` });
      }
      if (t.columnCount !== expectedCols.length || !Array.isArray(t.columns) || t.columns.length !== expectedCols.length) {
        tableOk = false;
        issues.push({ code: 'table-columns-mismatch', path: `tables.${tableName}.columns`, message: `expected ${expectedCols.length} columns` });
      } else {
        for (let ci = 0; ci < expectedCols.length; ci++) {
          const col = t.columns[ci];
          const exp = expectedCols[ci];
          if (!isPlainRecord(col) || col.name !== exp.name || col.type !== exp.type) {
            tableOk = false;
            issues.push({
              code: 'table-column-mismatch',
              path: `tables.${tableName}.columns[${ci}]`,
              message: `expected ${exp.name}:${exp.type}`,
            });
          }
        }
      }

      const ot = objByName.get(tableName);
      if (!ot) {
        tableOk = false;
        issues.push({ code: 'missing-object-type', path: `domainEntry.objectTypes.${tableName}`, message: `missing objectType for ${tableName}` });
      } else {
        if (ot.rid !== expectedObjRid) {
          tableOk = false;
          issues.push({ code: 'object-type-rid-mismatch', path: `domainEntry.objectTypes.${tableName}.rid`, message: `expected ${expectedObjRid}` });
        }
        if (ot.primaryKey !== expectedPk) {
          tableOk = false;
          issues.push({ code: 'object-type-pk-mismatch', path: `domainEntry.objectTypes.${tableName}.primaryKey`, message: `expected ${expectedPk}` });
        }
        if (ot.displayProperty !== expectedTitle) {
          tableOk = false;
          issues.push({ code: 'object-type-display-mismatch', path: `domainEntry.objectTypes.${tableName}.displayProperty`, message: `expected ${expectedTitle}` });
        }
      }
      if (tableOk) verifiedTableCount += 1;
    }
  }

  // Validate allowedSources alignment.
  const expectedSources = kenshoAllowedSources();
  const actualSources = registration.allowedSources;
  if (
    !Array.isArray(actualSources)
    || actualSources.length !== expectedSources.length
    || expectedSources.some((src, idx) => actualSources[idx] !== src)
  ) {
    issues.push({
      code: 'allowed-sources-mismatch',
      path: 'allowedSources',
      message: `expected ${expectedSources.join(', ')}`,
    });
  }

  // Validate crossDomainBridges.
  const bridges = registration.crossDomainBridges;
  if (!Array.isArray(bridges) || bridges.length === 0) {
    issues.push({ code: 'missing-cross-domain-bridges', path: 'crossDomainBridges', message: 'crossDomainBridges must be non-empty' });
  } else {
    for (let i = 0; i < bridges.length; i++) {
      const b = bridges[i];
      if (!isPlainRecord(b)) {
        issues.push({ code: 'invalid-bridge', path: `crossDomainBridges[${i}]`, message: 'bridge must be an object' });
        continue;
      }
      if (b.fromDomain !== KENSHO_ONTOLOGY_ID || typeof b.toDomain !== 'string' || b.toDomain === KENSHO_ONTOLOGY_ID) {
        issues.push({
          code: 'invalid-bridge-domains',
          path: `crossDomainBridges[${i}]`,
          message: `bridge must map fromDomain=${KENSHO_ONTOLOGY_ID} to a distinct toDomain`,
        });
      }
    }
  }

  // Validate L0 globe target metadata.
  const target = registration.l0GlobeTarget;
  if (!isPlainRecord(target)) {
    issues.push({ code: 'missing-l0-globe-target', path: 'l0GlobeTarget', message: 'l0GlobeTarget is required' });
  } else if (
    target.activeScale !== 'earth'
    || target.scaleLevel !== 0
    || target.frameId !== 'ITRF-WGS84'
    || target.projectionMode !== 'globe'
    || target.deckView !== '_GlobeView'
  ) {
    issues.push({
      code: 'invalid-l0-globe-target',
      path: 'l0GlobeTarget',
      message: 'l0GlobeTarget must target L0 earth ITRF-WGS84 globe _GlobeView',
    });
  }

  // Recompute and verify descriptorDigest strictly.
  const { descriptorDigest, ...bodyWithoutDigest } = registration;
  const expectedDigest = computeKenshoCatalogDescriptorDigest(bodyWithoutDigest as KenshoCatalogRegistrationBody);
  if (typeof descriptorDigest !== 'string' || descriptorDigest !== expectedDigest) {
    issues.push({
      code: 'descriptor-digest-mismatch',
      path: 'descriptorDigest',
      message: `expected ${expectedDigest}, got ${String(descriptorDigest)}`,
    });
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return {
    ok: true,
    descriptorDigest: expectedDigest,
    ddlSha256: KENSHO_DDL_SHA256,
    verifiedTableCount,
    issues: [],
  };
}

/** Validates zero-friction registration compatibility against the live DOMAIN_CATALOG without mutating it. */
export function verifyKenshoCatalogAgainstDomainCatalog(
  existingCatalog: readonly DomainCatalogEntry[],
  registration: KenshoCatalogRegistration = KENSHO_CATALOG_REGISTRATION,
): KenshoDomainCatalogCompatibilityResult {
  const selfCheck = verifyKenshoCatalogRegistration(registration);
  const issues: ValidationIssue[] = selfCheck.ok ? [] : [...selfCheck.issues];

  const existingIds = new Set(existingCatalog.map((d) => d.domainId));
  try {
    validateDomainCatalog([...existingCatalog, registration.domainEntry]);
  } catch (err) {
    issues.push({
      code: 'domain-catalog-merge-conflict',
      path: 'domainEntry',
      message: err instanceof Error ? err.message : String(err),
    });
  }

  for (let i = 0; i < registration.crossDomainBridges.length; i++) {
    const bridge = registration.crossDomainBridges[i];
    if (!existingIds.has(bridge.toDomain)) {
      issues.push({
        code: 'bridge-target-domain-missing',
        path: `crossDomainBridges[${i}].toDomain`,
        message: `target domain "${bridge.toDomain}" is not present in existing DOMAIN_CATALOG`,
      });
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return {
    ok: true,
    totalDomainCount: existingCatalog.length + 1,
    issues: [],
  };
}
