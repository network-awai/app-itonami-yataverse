// Unified EDN-to-Palantir-OSDK (.mts) Catalog, Codegen & Dual-Run Parity Meta-Ontology
// Kanji Item #655 — 21mbp local (Extreme SSD), pnpm + .ts/.mts only, zero .mjs
// Palantir Foundry OSDK: @osdk/maker@0.94.0 -> @osdk/generator@2.95.0 -> @osdk/client@2.95.0
// Compatible with Yataverse Foundry v2 Loopback OSDK Server (127.0.0.1:8788)
// Scope: cloud-itonami / kotoba-lang / network-awai / com-junkawasaki (GFTD and MITHRIL strictly excluded)
import {
  defineCreateObjectAction,
  defineLink,
  defineModifyObjectAction,
  defineObject,
} from "@osdk/maker";

const string = { type: "string" } as const;
const integer = { type: "integer" } as const;
const double = { type: "double" } as const;
const boolean = { type: "boolean" } as const;

// ── 1. Source Inventory & Rollout Control (2 Object Types) ─────────────────
export const rolloutWave = defineObject({
  apiName: "RolloutWave",
  displayName: "Rollout Wave",
  pluralDisplayName: "Rollout Waves",
  primaryKeyPropertyApiName: "waveId",
  titlePropertyApiName: "name",
  properties: {
    waveId: string, // wave-0-pilot | wave-1-cloud-itonami | wave-2-kotoba-awai | wave-3-com-junkawasaki | wave-4-long-tail
    name: string,
    scopeGroup: string, // all-scopes | cloud-itonami | kotoba-lang-network-awai | com-junkawasaki
    orderIndex: integer,
    status: string, // planned | pilot-active | in-progress | completed
    repoCount: integer,
    artifactCount: integer,
    pilotRepoIdsJson: string,
    exitCriteria: string,
    ownerBotsCsv: string,
  },
});

export const sourceRepository = defineObject({
  apiName: "SourceRepository",
  displayName: "Source Repository",
  pluralDisplayName: "Source Repositories",
  primaryKeyPropertyApiName: "repoId",
  titlePropertyApiName: "repoId",
  properties: {
    repoId: string, // org/name
    orgId: string, // cloud-itonami | kotoba-lang | network-awai | com-junkawasaki
    scopeGroup: string, // cloud-itonami | kotoba-lang-network-awai | com-junkawasaki
    name: string,
    canonicalPath: string,
    mirrorPathsJson: string,
    hasMirrors: boolean,
    ednDataCount: integer,
    ednExcludedToolchainCount: integer,
    ednExcludedSensitiveCount: integer,
    pairedNonEdnCount: integer,
    totalEdnBytes: integer,
    pilotSelected: boolean,
    migrationStatus: string, // discovered | pilot-generated | parity-verified | pr-opened | migrated
    rolloutWaveId: string,
    ownerBot: string,
    notes: string,
  },
});

// ── 2. EDN Artifacts & Inferred Schema Models (2 Object Types) ─────────────
export const ednDataArtifact = defineObject({
  apiName: "EdnDataArtifact",
  displayName: "EDN Data Artifact",
  pluralDisplayName: "EDN Data Artifacts",
  primaryKeyPropertyApiName: "artifactId",
  titlePropertyApiName: "relativePath",
  properties: {
    artifactId: string, // repoId::relativePath
    repoId: string,
    relativePath: string,
    absolutePath: string,
    fileName: string,
    artifactKind: string, // blueprint | schema | manifest | datascript-tx | facts | catalog | bots-registry | fleet-config | policy | adr-record | data-record | paired-non-edn
    format: string, // edn | yaml | yml | json
    sizeBytes: integer,
    sha256: string,
    parseStatus: string, // ok | multi-form | parse-warning | parse-error | paired-non-edn | deferred-large
    parseMessage: string,
    formCount: integer,
    topLevelKind: string, // map | vec | list | set | scalar | multi | non-edn | error
    namespacedMapCount: integer,
    taggedLiteralCount: integer,
    keyCount: integer,
    schemaFamily: string, // datascript-map | datomic-ident-vec | record-map | collection-map | manifest-spec | hybrid | non-edn
    pairedFilesJson: string,
    rolloutWaveId: string,
  },
});

export const ednSchemaModel = defineObject({
  apiName: "EdnSchemaModel",
  displayName: "EDN Schema Model",
  pluralDisplayName: "EDN Schema Models",
  primaryKeyPropertyApiName: "schemaModelId",
  titlePropertyApiName: "modelName",
  properties: {
    schemaModelId: string, // repoId::modelName
    repoId: string,
    artifactId: string,
    modelName: string,
    schemaKind: string, // datascript-map | datomic-ident-vec | record-map | collection-map | manifest-spec | hybrid
    entityNamespacesJson: string,
    attributeCount: integer,
    inferredObjectCount: integer,
    inferredLinkCount: integer,
    canonicalKeysJson: string,
    sourceSha256: string,
  },
});

// ── 3. Generated OSDK Specifications & Data Modules (2 Object Types) ───────
export const osdkObjectSpec = defineObject({
  apiName: "OsdkObjectSpec",
  displayName: "OSDK Object Spec",
  pluralDisplayName: "OSDK Object Specs",
  primaryKeyPropertyApiName: "objectSpecId",
  titlePropertyApiName: "apiName",
  properties: {
    objectSpecId: string, // repoId::apiName
    schemaModelId: string,
    repoId: string,
    apiName: string,
    displayName: string,
    primaryKeyProperty: string,
    titleProperty: string,
    propertyCount: integer,
    propertiesJson: string,
    sourceNamespace: string,
    generatedOntologyPath: string,
    makerCompiled: boolean,
  },
});

export const osdkDataModule = defineObject({
  apiName: "OsdkDataModule",
  displayName: "OSDK Data Module",
  pluralDisplayName: "OSDK Data Modules",
  primaryKeyPropertyApiName: "moduleId",
  titlePropertyApiName: "targetPath",
  properties: {
    moduleId: string, // repoId::relativePath
    repoId: string,
    artifactId: string,
    schemaModelId: string,
    targetPath: string,
    ontologyPath: string,
    exportName: string,
    recordCount: integer,
    keyMappingCount: integer,
    taggedValueCount: integer,
    moduleSha256: string,
    sourceSha256: string,
    dualMaintenanceMode: string, // mts-canonical-edn-retained | edn-only | mts-only
    generatedAt: string,
  },
});

// ── 4. Dual-Run Parity Verification & Migration PRs (2 Object Types) ───────
export const parityCheckRecord = defineObject({
  apiName: "ParityCheckRecord",
  displayName: "Parity Check Record",
  pluralDisplayName: "Parity Check Records",
  primaryKeyPropertyApiName: "checkId",
  titlePropertyApiName: "status",
  properties: {
    checkId: string, // parity::moduleId
    moduleId: string,
    artifactId: string,
    repoId: string,
    checkedAt: string,
    passed: boolean,
    status: string, // pass | fail | skipped-parse-error
    sourceSha256: string,
    moduleSha256: string,
    canonicalSourceHash: string,
    canonicalExportHash: string,
    diffCount: integer,
    diffSummary: string,
    durationMs: double,
  },
});

export const repoMigrationPr = defineObject({
  apiName: "RepoMigrationPr",
  displayName: "Repo Migration PR",
  pluralDisplayName: "Repo Migration PRs",
  primaryKeyPropertyApiName: "prId",
  titlePropertyApiName: "branchName",
  properties: {
    prId: string, // pr::repoId
    repoId: string,
    waveId: string,
    branchName: string,
    prUrl: string,
    state: string, // not-started | planned | draft | open | merged
    dualRunVerified: boolean,
    ednRetained: boolean,
    ownerBot: string,
    notes: string,
  },
});

// ── 5. Directed One-to-Many Links (14 Links) ───────────────────────────────
function link(
  apiName: string,
  one: any,
  listName: string,
  many: any,
  singleName: string,
  fk: string,
) {
  return defineLink({
    apiName,
    one: { object: one, metadata: { apiName: listName } },
    toMany: { object: many, metadata: { apiName: singleName } },
    manyForeignKeyProperty: fk,
  });
}

export const waveRepos = link("wave-repos", rolloutWave, "repositories", sourceRepository, "rolloutWave", "rolloutWaveId");
export const waveArtifacts = link("wave-artifacts", rolloutWave, "artifacts", ednDataArtifact, "rolloutWave", "rolloutWaveId");
export const waveMigrationPrs = link("wave-migration-prs", rolloutWave, "migrationPrs", repoMigrationPr, "rolloutWave", "waveId");

export const repoArtifacts = link("repo-artifacts", sourceRepository, "artifacts", ednDataArtifact, "repository", "repoId");
export const repoSchemaModels = link("repo-schema-models", sourceRepository, "schemaModels", ednSchemaModel, "repository", "repoId");
export const repoObjectSpecs = link("repo-object-specs", sourceRepository, "objectSpecs", osdkObjectSpec, "repository", "repoId");
export const repoDataModules = link("repo-data-modules", sourceRepository, "dataModules", osdkDataModule, "repository", "repoId");
export const repoParityChecks = link("repo-parity-checks", sourceRepository, "parityChecks", parityCheckRecord, "repository", "repoId");
export const repoMigrationPrs = link("repo-migration-prs", sourceRepository, "migrationPrs", repoMigrationPr, "repository", "repoId");

export const artifactSchemaModels = link("artifact-schema-models", ednDataArtifact, "schemaModels", ednSchemaModel, "artifact", "artifactId");
export const artifactDataModules = link("artifact-data-modules", ednDataArtifact, "dataModules", osdkDataModule, "artifact", "artifactId");
export const artifactParityChecks = link("artifact-parity-checks", ednDataArtifact, "parityChecks", parityCheckRecord, "artifact", "artifactId");

export const schemaObjectSpecs = link("schema-object-specs", ednSchemaModel, "objectSpecs", osdkObjectSpec, "schemaModel", "schemaModelId");
export const moduleParityChecks = link("module-parity-checks", osdkDataModule, "parityChecks", parityCheckRecord, "dataModule", "moduleId");

// ── 6. Typed OSDK Actions (11 Actions) ─────────────────────────────────────
const createAction = (objectType: any, apiName: string, displayName: string, description: string) =>
  defineCreateObjectAction({
    objectType,
    apiName,
    displayName,
    description,
    primaryKeyOption: "userInput",
  });

const modifyAction = (objectType: any, apiName: string, displayName: string, description: string) =>
  defineModifyObjectAction({
    objectType,
    apiName,
    displayName,
    description,
  });

export const defineRolloutWaveAction = createAction(rolloutWave, "define-rollout-wave", "Define Rollout Wave", "Register or update an EDN-to-OSDK migration rollout wave.");
export const updateRolloutWaveAction = modifyAction(rolloutWave, "update-rollout-wave", "Update Rollout Wave", "Update rollout wave status and progress counters.");
export const registerSourceRepository = createAction(sourceRepository, "register-source-repository", "Register Source Repository", "Register a canonical local repository and its deduplicated mirrors.");
export const updateSourceRepository = modifyAction(sourceRepository, "update-source-repository", "Update Source Repository", "Update repository pilot/parity/migration status.");
export const recordEdnDataArtifact = createAction(ednDataArtifact, "record-edn-data-artifact", "Record EDN Data Artifact", "Record a discovered EDN data/schema artifact or paired structured definition.");
export const recordEdnSchemaModel = createAction(ednSchemaModel, "record-edn-schema-model", "Record EDN Schema Model", "Record an inferred EDN schema model extracted from an artifact.");
export const recordOsdkObjectSpec = createAction(osdkObjectSpec, "record-osdk-object-spec", "Record OSDK Object Spec", "Record a generated @osdk/maker object type specification.");
export const recordOsdkDataModule = createAction(osdkDataModule, "record-osdk-data-module", "Record OSDK Data Module", "Record a generated typed .osdk.mts data module.");
export const recordParityCheck = createAction(parityCheckRecord, "record-parity-check", "Record Parity Check", "Record a dual-run lossless parity verification result.");
export const planRepoMigrationPr = createAction(repoMigrationPr, "plan-repo-migration-pr", "Plan Repo Migration PR", "Create a planned migration PR tracking entry for a repository.");
export const updateRepoMigrationPr = modifyAction(repoMigrationPr, "update-repo-migration-pr", "Update Repo Migration PR", "Update migration PR state and dual-run verification flags.");
