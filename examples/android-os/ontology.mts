import { defineLink, defineObject } from '@osdk/maker';

const string = { type: 'string' } as const;

export const androidSource = defineObject({
  apiName: 'AndroidSource', displayName: 'Android source', pluralDisplayName: 'Android sources',
  primaryKeyPropertyApiName: 'sourceId', titlePropertyApiName: 'label',
  properties: { sourceId: string, label: string, publisher: string, url: string, revision: string, reviewedOn: { type: 'date' } },
});

export const androidDomain = defineObject({
  apiName: 'AndroidDomain', displayName: 'Android domain', pluralDisplayName: 'Android domains',
  primaryKeyPropertyApiName: 'domainId', titlePropertyApiName: 'label',
  properties: { domainId: string, label: string, scope: string, nextCoverage: string },
});

export const androidConcept = defineObject({
  apiName: 'AndroidConcept', displayName: 'Android concept', pluralDisplayName: 'Android concepts',
  primaryKeyPropertyApiName: 'conceptId', titlePropertyApiName: 'label',
  properties: { conceptId: string, label: string, kind: string, domainId: string, sourceId: string, summary: string },
});

export const androidRelationship = defineObject({
  apiName: 'AndroidRelationship', displayName: 'Android relationship', pluralDisplayName: 'Android relationships',
  primaryKeyPropertyApiName: 'relationshipId', titlePropertyApiName: 'predicate',
  properties: { relationshipId: string, subjectId: string, predicate: string, objectId: string, sourceId: string },
});

export const androidRequirement = defineObject({
  apiName: 'AndroidRequirement', displayName: 'Android requirement', pluralDisplayName: 'Android requirements',
  primaryKeyPropertyApiName: 'requirementId', titlePropertyApiName: 'label',
  properties: { requirementId: string, label: string, conceptId: string, sourceId: string, scope: string, criterion: string, authority: string },
});

export const androidVerification = defineObject({
  apiName: 'AndroidVerification', displayName: 'Android verification', pluralDisplayName: 'Android verifications',
  primaryKeyPropertyApiName: 'verificationId', titlePropertyApiName: 'label',
  properties: { verificationId: string, label: string, requirementId: string, sourceId: string, environment: string, procedure: string },
});

export const androidTarget = defineObject({
  apiName: 'AndroidTarget', displayName: 'Android target', pluralDisplayName: 'Android targets',
  primaryKeyPropertyApiName: 'targetId', titlePropertyApiName: 'label',
  properties: { targetId: string, label: string, environment: string, architecture: string, sourceId: string },
});

export const androidBuild = defineObject({
  apiName: 'AndroidBuild', displayName: 'Android build', pluralDisplayName: 'Android builds',
  primaryKeyPropertyApiName: 'buildId', titlePropertyApiName: 'fingerprint',
  properties: { buildId: string, fingerprint: string, manifestSha256: string, targetId: string, variant: string },
});

export const androidArtifact = defineObject({
  apiName: 'AndroidArtifact', displayName: 'Android artifact', pluralDisplayName: 'Android artifacts',
  primaryKeyPropertyApiName: 'artifactId', titlePropertyApiName: 'label',
  properties: { artifactId: string, label: string, buildId: string, sha256: string, kind: string, signingClass: string },
});

export const androidEvidence = defineObject({
  apiName: 'AndroidEvidence', displayName: 'Android evidence', pluralDisplayName: 'Android evidence records',
  primaryKeyPropertyApiName: 'evidenceId', titlePropertyApiName: 'result',
  properties: { evidenceId: string, verificationId: string, artifactId: string, result: string, observedAt: { type: 'timestamp' }, receiptUri: string },
});

export const androidRuntimeObservation = defineObject({
  apiName: 'AndroidRuntimeObservation', displayName: 'Android runtime observation', pluralDisplayName: 'Android runtime observations',
  primaryKeyPropertyApiName: 'observationId', titlePropertyApiName: 'finding',
  properties: {
    observationId: string, targetId: string, verificationId: string, sourceId: string,
    bootMode: string, fingerprint: string, observedAt: { type: 'timestamp' },
    capability: string, outcome: string, finding: string,
  },
});

export const androidShipmentCheckpoint = defineObject({
  apiName: 'AndroidShipmentCheckpoint', displayName: 'Android shipment checkpoint',
  pluralDisplayName: 'Android shipment checkpoints',
  primaryKeyPropertyApiName: 'checkpointId', titlePropertyApiName: 'label',
  properties: {
    checkpointId: string, group: string, label: string, subject: string,
    targetId: string, sourceId: string, observedOn: { type: 'date' },
    artifact: string, publication: string, device: string,
  },
});

defineLink({
  apiName: 'target-shipment-checkpoints',
  one: { object: androidTarget, metadata: { apiName: 'shipmentCheckpoints' } },
  toMany: { object: androidShipmentCheckpoint, metadata: { apiName: 'target' } },
  manyForeignKeyProperty: 'targetId',
});

defineLink({
  apiName: 'source-shipment-checkpoints',
  one: { object: androidSource, metadata: { apiName: 'shipmentCheckpoints' } },
  toMany: { object: androidShipmentCheckpoint, metadata: { apiName: 'source' } },
  manyForeignKeyProperty: 'sourceId',
});

export const androidOrganization = defineObject({
  apiName: 'AndroidOrganization', displayName: 'Android organization', pluralDisplayName: 'Android organizations',
  primaryKeyPropertyApiName: 'organizationId', titlePropertyApiName: 'label',
  properties: { organizationId: string, label: string, kind: string, sourceId: string },
});

export const androidEngineer = defineObject({
  apiName: 'AndroidEngineer', displayName: 'Android engineer', pluralDisplayName: 'Android engineers',
  primaryKeyPropertyApiName: 'engineerId', titlePropertyApiName: 'label',
  properties: { engineerId: string, label: string, sourceId: string },
});

export const androidContribution = defineObject({
  apiName: 'AndroidContribution', displayName: 'Android contribution', pluralDisplayName: 'Android contributions',
  primaryKeyPropertyApiName: 'contributionId', titlePropertyApiName: 'role',
  properties: { contributionId: string, engineerId: string, organizationId: string, conceptId: string, sourceId: string, role: string, period: string },
});

export const androidMilestone = defineObject({
  apiName: 'AndroidMilestone', displayName: 'Android milestone', pluralDisplayName: 'Android milestones',
  primaryKeyPropertyApiName: 'milestoneId', titlePropertyApiName: 'label',
  properties: { milestoneId: string, label: string, conceptId: string, sourceId: string, occurred: string },
});

export const androidRepository = defineObject({
  apiName: 'AndroidRepository', displayName: 'Android repository', pluralDisplayName: 'Android repositories',
  primaryKeyPropertyApiName: 'repositoryId', titlePropertyApiName: 'label',
  properties: { repositoryId: string, label: string, conceptId: string, organizationId: string, host: string, url: string },
});

export const androidRevision = defineObject({
  apiName: 'AndroidRevision', displayName: 'Android revision', pluralDisplayName: 'Android revisions',
  primaryKeyPropertyApiName: 'revisionId', titlePropertyApiName: 'sha',
  properties: { revisionId: string, repositoryId: string, sha: string, ref: string, kind: string, authorName: string, committedAt: { type: 'timestamp' }, observedAt: { type: 'timestamp' }, url: string, sourceUrl: string },
});

export const androidRepositoryObservation = defineObject({
  apiName: 'AndroidRepositoryObservation', displayName: 'Android repository observation', pluralDisplayName: 'Android repository observations',
  primaryKeyPropertyApiName: 'observationId', titlePropertyApiName: 'observedAt',
  properties: { observationId: string, repositoryId: string, observedAt: { type: 'timestamp' }, starCount: { type: 'integer' }, url: string },
});

defineLink({
  apiName: 'domain-concepts',
  one: { object: androidDomain, metadata: { apiName: 'concepts' } },
  toMany: { object: androidConcept, metadata: { apiName: 'domain' } },
  manyForeignKeyProperty: 'domainId',
});
defineLink({
  apiName: 'source-concepts',
  one: { object: androidSource, metadata: { apiName: 'concepts' } },
  toMany: { object: androidConcept, metadata: { apiName: 'source' } },
  manyForeignKeyProperty: 'sourceId',
});
defineLink({
  apiName: 'concept-outgoing',
  one: { object: androidConcept, metadata: { apiName: 'outgoingRelationships' } },
  toMany: { object: androidRelationship, metadata: { apiName: 'subject' } },
  manyForeignKeyProperty: 'subjectId',
});
defineLink({
  apiName: 'concept-incoming',
  one: { object: androidConcept, metadata: { apiName: 'incomingRelationships' } },
  toMany: { object: androidRelationship, metadata: { apiName: 'relatedConcept' } },
  manyForeignKeyProperty: 'objectId',
});
defineLink({
  apiName: 'source-relationships',
  one: { object: androidSource, metadata: { apiName: 'relationships' } },
  toMany: { object: androidRelationship, metadata: { apiName: 'source' } },
  manyForeignKeyProperty: 'sourceId',
});
defineLink({
  apiName: 'concept-requirements',
  one: { object: androidConcept, metadata: { apiName: 'requirements' } },
  toMany: { object: androidRequirement, metadata: { apiName: 'concept' } },
  manyForeignKeyProperty: 'conceptId',
});
defineLink({
  apiName: 'source-requirements',
  one: { object: androidSource, metadata: { apiName: 'requirements' } },
  toMany: { object: androidRequirement, metadata: { apiName: 'source' } },
  manyForeignKeyProperty: 'sourceId',
});
defineLink({
  apiName: 'requirement-verifications',
  one: { object: androidRequirement, metadata: { apiName: 'verifications' } },
  toMany: { object: androidVerification, metadata: { apiName: 'requirement' } },
  manyForeignKeyProperty: 'requirementId',
});
defineLink({
  apiName: 'source-verifications',
  one: { object: androidSource, metadata: { apiName: 'verifications' } },
  toMany: { object: androidVerification, metadata: { apiName: 'source' } },
  manyForeignKeyProperty: 'sourceId',
});
defineLink({
  apiName: 'source-targets',
  one: { object: androidSource, metadata: { apiName: 'targets' } },
  toMany: { object: androidTarget, metadata: { apiName: 'source' } },
  manyForeignKeyProperty: 'sourceId',
});
defineLink({
  apiName: 'target-builds',
  one: { object: androidTarget, metadata: { apiName: 'builds' } },
  toMany: { object: androidBuild, metadata: { apiName: 'target' } },
  manyForeignKeyProperty: 'targetId',
});
defineLink({
  apiName: 'build-artifacts',
  one: { object: androidBuild, metadata: { apiName: 'artifacts' } },
  toMany: { object: androidArtifact, metadata: { apiName: 'build' } },
  manyForeignKeyProperty: 'buildId',
});
defineLink({
  apiName: 'artifact-evidence',
  one: { object: androidArtifact, metadata: { apiName: 'evidence' } },
  toMany: { object: androidEvidence, metadata: { apiName: 'artifact' } },
  manyForeignKeyProperty: 'artifactId',
});
defineLink({
  apiName: 'verification-evidence',
  one: { object: androidVerification, metadata: { apiName: 'evidence' } },
  toMany: { object: androidEvidence, metadata: { apiName: 'verification' } },
  manyForeignKeyProperty: 'verificationId',
});

defineLink({
  apiName: 'target-runtime-observations',
  one: { object: androidTarget, metadata: { apiName: 'runtimeObservations' } },
  toMany: { object: androidRuntimeObservation, metadata: { apiName: 'target' } },
  manyForeignKeyProperty: 'targetId',
});
defineLink({
  apiName: 'verification-runtime-observations',
  one: { object: androidVerification, metadata: { apiName: 'runtimeObservations' } },
  toMany: { object: androidRuntimeObservation, metadata: { apiName: 'verification' } },
  manyForeignKeyProperty: 'verificationId',
});
defineLink({
  apiName: 'source-runtime-observations',
  one: { object: androidSource, metadata: { apiName: 'runtimeObservations' } },
  toMany: { object: androidRuntimeObservation, metadata: { apiName: 'source' } },
  manyForeignKeyProperty: 'sourceId',
});

defineLink({
  apiName: 'source-organizations',
  one: { object: androidSource, metadata: { apiName: 'organizations' } },
  toMany: { object: androidOrganization, metadata: { apiName: 'source' } },
  manyForeignKeyProperty: 'sourceId',
});

defineLink({
  apiName: 'source-engineers',
  one: { object: androidSource, metadata: { apiName: 'engineers' } },
  toMany: { object: androidEngineer, metadata: { apiName: 'source' } },
  manyForeignKeyProperty: 'sourceId',
});

defineLink({
  apiName: 'engineer-contributions',
  one: { object: androidEngineer, metadata: { apiName: 'contributions' } },
  toMany: { object: androidContribution, metadata: { apiName: 'engineer' } },
  manyForeignKeyProperty: 'engineerId',
});

defineLink({
  apiName: 'organization-contributions',
  one: { object: androidOrganization, metadata: { apiName: 'contributions' } },
  toMany: { object: androidContribution, metadata: { apiName: 'organization' } },
  manyForeignKeyProperty: 'organizationId',
});

defineLink({
  apiName: 'concept-contributions',
  one: { object: androidConcept, metadata: { apiName: 'contributions' } },
  toMany: { object: androidContribution, metadata: { apiName: 'concept' } },
  manyForeignKeyProperty: 'conceptId',
});

defineLink({
  apiName: 'source-contributions',
  one: { object: androidSource, metadata: { apiName: 'contributions' } },
  toMany: { object: androidContribution, metadata: { apiName: 'source' } },
  manyForeignKeyProperty: 'sourceId',
});

defineLink({
  apiName: 'concept-milestones',
  one: { object: androidConcept, metadata: { apiName: 'milestones' } },
  toMany: { object: androidMilestone, metadata: { apiName: 'concept' } },
  manyForeignKeyProperty: 'conceptId',
});

defineLink({
  apiName: 'source-milestones',
  one: { object: androidSource, metadata: { apiName: 'milestones' } },
  toMany: { object: androidMilestone, metadata: { apiName: 'source' } },
  manyForeignKeyProperty: 'sourceId',
});

defineLink({
  apiName: 'concept-repositories',
  one: { object: androidConcept, metadata: { apiName: 'repositories' } },
  toMany: { object: androidRepository, metadata: { apiName: 'concept' } },
  manyForeignKeyProperty: 'conceptId',
});

defineLink({
  apiName: 'organization-repositories',
  one: { object: androidOrganization, metadata: { apiName: 'repositories' } },
  toMany: { object: androidRepository, metadata: { apiName: 'organization' } },
  manyForeignKeyProperty: 'organizationId',
});

defineLink({
  apiName: 'repository-revisions',
  one: { object: androidRepository, metadata: { apiName: 'revisions' } },
  toMany: { object: androidRevision, metadata: { apiName: 'repository' } },
  manyForeignKeyProperty: 'repositoryId',
});

defineLink({
  apiName: 'repository-observations',
  one: { object: androidRepository, metadata: { apiName: 'starObservations' } },
  toMany: { object: androidRepositoryObservation, metadata: { apiName: 'repository' } },
  manyForeignKeyProperty: 'repositoryId',
});
