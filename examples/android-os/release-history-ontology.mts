// Dated evidence from the first 7735HS factory install and OTA preparation (2026-12-03 to 2026-12-05):
// the procedure that was followed, what each attempt showed, and which explanations it supported.
// Later facts live in shipment-data, device-debug-access, fleet-ota, secure-boot and device-operations.
import { defineLink, defineObject } from '@osdk/maker';

const string = { type: 'string' } as const;
const date = { type: 'date' } as const;

const source = defineObject({
  apiName: 'ReleaseHistorySource', displayName: 'Release history source', pluralDisplayName: 'Release history sources',
  primaryKeyPropertyApiName: 'sourceId', titlePropertyApiName: 'label',
  properties: { sourceId: string, label: string, publisher: string, url: string, revision: string, reviewedOn: date },
});

const step = defineObject({
  apiName: 'ReleaseProcedureStep', displayName: 'Release procedure step', pluralDisplayName: 'Release procedure steps',
  primaryKeyPropertyApiName: 'stepId', titlePropertyApiName: 'label',
  properties: {
    stepId: string, stageId: string, sourceId: string, label: string, evidenceScope: string,
    procedure: string, passEvidence: string, onFailure: string,
  },
});

const dependency = defineObject({
  apiName: 'ReleaseProcedureDependency', displayName: 'Release procedure dependency',
  pluralDisplayName: 'Release procedure dependencies',
  primaryKeyPropertyApiName: 'dependencyId', titlePropertyApiName: 'dependencyId',
  properties: { dependencyId: string, stepId: string, prerequisiteId: string },
});

const observation = defineObject({
  apiName: 'ReleaseProcedureObservation', displayName: 'Release procedure observation',
  pluralDisplayName: 'Release procedure observations',
  primaryKeyPropertyApiName: 'observationId', titlePropertyApiName: 'observationId',
  properties: {
    observationId: string, stepId: string, sourceId: string, scope: string, outcome: string,
    evidence: string, resume: string, observedOn: date,
  },
});

const scenario = defineObject({
  apiName: 'BootDiagnosticScenario', displayName: 'Boot diagnostic scenario', pluralDisplayName: 'Boot diagnostic scenarios',
  primaryKeyPropertyApiName: 'scenarioId', titlePropertyApiName: 'hypothesis',
  properties: {
    scenarioId: string, observationId: string, layer: string, assessment: string,
    hypothesis: string, reasoning: string, nextObservation: string,
  },
});

const otaScenario = defineObject({
  apiName: 'OtaPreflightScenario', displayName: 'OTA preflight scenario', pluralDisplayName: 'OTA preflight scenarios',
  primaryKeyPropertyApiName: 'scenarioId', titlePropertyApiName: 'label',
  properties: { scenarioId: string, label: string, phase: string, environment: string, requiredEvidence: string },
});

const otaFinding = defineObject({
  apiName: 'OtaPreflightFinding', displayName: 'OTA preflight finding', pluralDisplayName: 'OTA preflight findings',
  primaryKeyPropertyApiName: 'findingId', titlePropertyApiName: 'findingId',
  properties: {
    findingId: string, scenarioId: string, buildId: string, targetFilesSha256: string,
    outcome: string, sourceId: string, detail: string, phase: string,
  },
});

defineLink({ apiName: 'release-history-procedure-dependencies',
  one: { object: step, metadata: { apiName: 'prerequisites' } },
  toMany: { object: dependency, metadata: { apiName: 'step' } }, manyForeignKeyProperty: 'stepId' });
defineLink({ apiName: 'release-history-procedure-prerequisites',
  one: { object: step, metadata: { apiName: 'requiredBy' } },
  toMany: { object: dependency, metadata: { apiName: 'prerequisite' } }, manyForeignKeyProperty: 'prerequisiteId' });
defineLink({ apiName: 'release-history-step-observations',
  one: { object: step, metadata: { apiName: 'observations' } },
  toMany: { object: observation, metadata: { apiName: 'step' } }, manyForeignKeyProperty: 'stepId' });
defineLink({ apiName: 'release-history-observation-scenarios',
  one: { object: observation, metadata: { apiName: 'diagnosticScenarios' } },
  toMany: { object: scenario, metadata: { apiName: 'observation' } }, manyForeignKeyProperty: 'observationId' });
defineLink({ apiName: 'release-history-ota-findings',
  one: { object: otaScenario, metadata: { apiName: 'findings' } },
  toMany: { object: otaFinding, metadata: { apiName: 'scenario' } }, manyForeignKeyProperty: 'scenarioId' });
defineLink({ apiName: 'release-history-source-steps',
  one: { object: source, metadata: { apiName: 'steps' } },
  toMany: { object: step, metadata: { apiName: 'reference' } }, manyForeignKeyProperty: 'sourceId' });
defineLink({ apiName: 'release-history-source-observations',
  one: { object: source, metadata: { apiName: 'observations' } },
  toMany: { object: observation, metadata: { apiName: 'source' } }, manyForeignKeyProperty: 'sourceId' });
defineLink({ apiName: 'release-history-source-ota-findings',
  one: { object: source, metadata: { apiName: 'otaFindings' } },
  toMany: { object: otaFinding, metadata: { apiName: 'source' } }, manyForeignKeyProperty: 'sourceId' });
